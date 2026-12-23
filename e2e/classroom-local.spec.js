import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import ar from '../src/i18n/ar.js';

const fixturePath = '/__classroom_local_acceptance__';
const roster = [
  { userId: 'local-student-1', name: 'طالب الاختبار الأول' },
  { userId: 'local-student-2', name: 'طالب الاختبار الثاني' },
];

async function mountClassroomComponents(page, { reportFailures = 0, stage = false, endFailures = 0, trial = false, role = 'teacher', patchFailures = 0, reviewBoard = false } = {}) {
  const requests = [];
  const unexpectedRequests = [];
  const errors = [];
  const quranRequests = [];
  let remainingReportFailures = reportFailures;
  let remainingPatchFailures = patchFailures;
  let attendance = roster.map((student) => ({ student: student.userId, status: 'attended' }));
  let remainingEndFailures = endFailures;
  let canonicalState = {
    updatedAtMs: Date.now(),
    mushaf: { page: 1, surahNumber: 1, displayMode: 'stream', pinnedMistakes: [] },
    workflow: { profileKey: 'group_focused', activeStepId: 'opening', completedStepIds: [] },
    controls: { activeStageTab: reviewBoard ? 'whiteboard' : 'mushaf', sessionEnded: false },
    circleQueue: { activeReciterId: roster[0].userId, activeReciterName: roster[0].name, completedStudentIds: [] },
    ...(reviewBoard ? {
      whiteboard: {
        mode: 'miniboards',
        permission: 'all_miniboards',
        boardsFrozen: false,
        delegatedStudentId: '',
        delegatedStudentName: '',
        featuredStudentId: '',
        ayahText: '',
        compareText: '',
        stripTashkeel: false,
        syllableMode: false,
        tracingLetter: 'ب',
        strokes: [],
        stamps: [{ id: 'main-keep', glyph: 'َ', x: 500, y: 300, colorKey: 'madd' }],
        studentBoards: {
          [roster[0].userId]: {
            studentId: roster[0].userId,
            studentName: roster[0].name,
            strokes: [],
            stamps: [{ id: 'student-damma', glyph: 'ُ', x: 320, y: 220, colorKey: 'madd' }],
            badge: '',
            updatedAt: Date.now(),
          },
        },
        teleportNonce: 0,
      },
    } : {}),
  };
  const baseURL = test.info().project.use.baseURL || process.env.CLASSROOM_TEST_BASE_URL || 'http://127.0.0.1:3500';
  const origin = new URL(baseURL).origin;
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname);
  const drawerSource = await (await page.request.get('/src/pages/LiveRoom/ClassroomActionDrawer.jsx')).text();
  const harvestSource = await (await page.request.get('/src/pages/LiveRoom/InRoomHarvestCard.jsx')).text();
  const mainSource = await (await page.request.get('/src/main.jsx')).text();
  const reactURL = drawerSource.match(/from\s+["']([^"']*\/react\.js[^"']*)["']/)?.[1];
  const i18nURL = drawerSource.match(/from\s+["']([^"']*\/i18n\/index\.jsx(?:\?[^"']*)?)["']/)?.[1];
  const toastProviderURL = harvestSource.match(/from\s+["']([^"']*\/context\/ToastProvider\.jsx(?:\?[^"']*)?)["']/)?.[1];
  const reactDomURL = mainSource.match(/from\s+["']([^"']*react-dom_client\.js[^"']*)["']/)?.[1];
  expect(reactURL, 'Vite React dependency import').toBeTruthy();
  expect(i18nURL, 'Vite I18n module import').toBeTruthy();
  expect(toastProviderURL, 'Vite ToastProvider module import').toBeTruthy();
  expect(reactDomURL, 'Vite ReactDOM dependency import').toBeTruthy();
  page.on('pageerror', (error) => errors.push(error.message));

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (stage && url.origin === 'https://api.alquran.cloud' && /^\/v1\/page\/\d+\/quran-uthmani$/.test(url.pathname)) {
      quranRequests.push(url.pathname);
      await route.fulfill({ json: { data: { ayahs: [
        { numberInSurah: 1, surah: { number: 1, name: 'سُورَةُ ٱلْفَاتِحَةِ' }, text: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ' },
        { numberInSurah: 2, surah: { number: 1, name: 'سُورَةُ ٱلْفَاتِحَةِ' }, text: 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ' },
      ] } } });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const method = request.method();
      if (method === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*' } });
        return;
      }
      const entry = { method, path: url.pathname, body: request.postDataJSON() };
      requests.push(entry);
      const stageEndpoint = stage && url.pathname.match(/^\/api\/live\/sessions\/classroom-local-room\/(state|stream|live|end)$/)?.[1];
      const fixtureHeaders = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' };
      if (stageEndpoint === 'stream') {
        await route.fulfill({ status: 404, headers: fixtureHeaders, json: { message: 'Fixture uses canonical HTTP state; no live SSE service' } });
        return;
      }
      if (stageEndpoint === 'state') {
        if (method === 'PATCH') {
          const patch = entry.body || {};
          if (remainingPatchFailures > 0) {
            remainingPatchFailures -= 1;
            await route.fulfill({ status: 503, headers: fixtureHeaders, json: { message: 'LOCAL_STATE_RETRY_REQUIRED', code: 'LOCAL_STATE_RETRY_REQUIRED' } });
            return;
          }
          for (const [key, value] of Object.entries(patch)) {
            if (key === 'whiteboard' && value && typeof value === 'object') {
              const { addStamp, removeStampId, targetStudentBoardId, targetStudentName: _targetStudentName, ...rest } = value;
              canonicalState.whiteboard = { ...canonicalState.whiteboard, ...rest };
              const targetId = String(targetStudentBoardId || '').replace(/^student:/, '');
              if (addStamp || removeStampId) {
                if (targetId) {
                  const board = canonicalState.whiteboard.studentBoards && canonicalState.whiteboard.studentBoards[targetId];
                  if (!board) {
                    await route.fulfill({ status: 409, headers: fixtureHeaders, json: { message: 'INVALID_WHITEBOARD_TARGET', code: 'INVALID_WHITEBOARD_TARGET' } });
                    return;
                  }
                  const stamps = addStamp
                    ? [...(board.stamps || []), { id: addStamp.id || ('sp_' + Date.now()), ...addStamp }]
                    : (board.stamps || []).filter((stamp) => stamp.id !== removeStampId);
                  canonicalState.whiteboard.studentBoards = {
                    ...canonicalState.whiteboard.studentBoards,
                    [targetId]: { ...board, stamps, updatedAt: Date.now() },
                  };
                } else if (addStamp) {
                  canonicalState.whiteboard.stamps = [...(canonicalState.whiteboard.stamps || []), { id: addStamp.id || ('sp_' + Date.now()), ...addStamp }];
                } else {
                  canonicalState.whiteboard.stamps = (canonicalState.whiteboard.stamps || []).filter((stamp) => stamp.id !== removeStampId);
                }
              }
            } else {
              canonicalState[key] = value && typeof value === 'object' && !Array.isArray(value)
                ? { ...canonicalState[key], ...value }
                : value;
            }
          }
          if (patch.workflow?.setStepId) canonicalState.workflow.activeStepId = patch.workflow.setStepId;
          canonicalState.updatedAtMs += 1;
        }
        await route.fulfill({ headers: fixtureHeaders, json: { classroomState: canonicalState } });
        return;
      }
      if (stageEndpoint === 'end' || (stageEndpoint === 'live' && entry.body?.endSession)) {
        const failed = remainingEndFailures > 0;
        if (stageEndpoint === 'live' && failed) remainingEndFailures -= 1;
        await route.fulfill({ status: failed ? 503 : 200, headers: fixtureHeaders, json: failed ? { message: 'LOCAL_ROOM_END_RETRY_REQUIRED' } : { success: true } });
        return;
      }
      if (stageEndpoint === 'live') {
        await route.fulfill({ headers: fixtureHeaders, json: { success: true } });
        return;
      }
      if (stage && roster.some((student) => url.pathname === `/api/mushaf-progress/student/${student.userId}`)) {
        await route.fulfill({ headers: fixtureHeaders, json: { annotations: [], openMistakes: [] } });
        return;
      }
      const isFixtureSession = /^\/api\/sessions\/classroom-local-fixture\/(attendance|complete|report)$/.test(url.pathname);
      const isRefresh = url.pathname === '/api/auth/refresh';
      if (!isFixtureSession && !isRefresh) {
        unexpectedRequests.push(`${method} ${url.pathname}`);
        await route.fulfill({ status: 500, json: { message: 'Unexpected fixture API' } });
        return;
      }
      const reportFailed = url.pathname.endsWith('/report') && remainingReportFailures-- > 0;
      if (url.pathname.endsWith('/attendance')) {
        attendance = entry.body.records.map((record) => ({ student: record.studentId, status: record.status }));
      }
      await route.fulfill({
        status: reportFailed ? 503 : 200,
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' },
        json: reportFailed ? { message: 'LOCAL_REPORT_RETRY_REQUIRED' } : {
          success: true,
          accessToken: 'local-browser-fixture',
          session: { status: 'completed', attendance },
          dispatchSummary: (entry.body?.studentReports || []).map((report) => ({
            studentId: report.student,
            sentToWhatsApp: true,
            whatsappDeliveryStatus: 'sent',
            deliveredToGuardianChat: true,
          })),
        },
      });
      return;
    }
    if (url.origin !== origin) {
      unexpectedRequests.push(`${request.method()} ${url.origin}${url.pathname}`);
      await route.abort('blockedbyclient');
      return;
    }
    if (url.pathname !== fixturePath) {
      await route.continue();
      return;
    }
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>Local classroom acceptance fixture</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="root"></div><script type="module">
import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
localStorage.setItem('locale', 'ar');
const React = (await import(${JSON.stringify(reactURL)})).default;
const ReactDOM = await import(${JSON.stringify(reactDomURL)});
const { createRoot } = ReactDOM.default || ReactDOM;
const { I18nProvider } = await import(${JSON.stringify(i18nURL)});
const { ToastProvider } = await import(${JSON.stringify(toastProviderURL)});
const { default: Drawer } = await import('/src/pages/LiveRoom/ClassroomActionDrawer.jsx');
const { default: Harvest } = await import('/src/pages/LiveRoom/InRoomHarvestCard.jsx');
const { resolveActiveChildId, buildGuardianDashboardPath } = await import('/src/pages/LiveRoom/activeChildContext.js');
const { ClassroomStageCore } = ${stage ? "await import('/src/pages/LiveRoom/LiveRoom.jsx')" : '{}'};
await Promise.all([import('/src/index.css'), import('/src/App.css'), import('/src/pages/LiveRoom/LiveRoom.css')]);
const roster = ${JSON.stringify(roster)};
const profile = { profileKey: 'group_focused', track: 'memorization', features: { turnQueue: true, siblingSwitcher: false, gamification: true, hifzVeil: true } };
const emptyArray = [];
const online = new Set(roster.map((student) => student.userId));
const pages = [1, 2];
const h = React.createElement;
function StageFixture() {
  const [disconnects, setDisconnects] = React.useState(0);
  const [exits, setExits] = React.useState(0);
  const [selectedSharedChildId, setSelectedSharedChildId] = React.useState('');
  const [exitRoute, setExitRoute] = React.useState('');
  const isTeacher = ${JSON.stringify(role)} === 'teacher';
  const isGuardian = ${JSON.stringify(role)} === 'guardian';
  const isSharedDevice = ${JSON.stringify(role)} === 'family';
  const sharedChildren = isSharedDevice ? roster.map((student) => ({ id: student.userId, name: student.name })) : [];
  const asStudentParam = roster[0].userId;
  const activeChildId = isSharedDevice
    ? resolveActiveChildId({
        selectedChildId: selectedSharedChildId,
        permissions: { sharedChildren, activeStudentId: roster[0].userId },
        sharedChildren,
        asStudent: asStudentParam,
      })
    : roster[0].userId;
  const room = React.useMemo(() => ({
    name: 'classroom-local-room', state: 'connected', remoteParticipants: new Map(),
    on() { return this; }, off() { return this; },
    disconnect() { this.state = 'disconnected'; setDisconnects((count) => count + 1); },
  }), []);
  const participants = React.useMemo(() => roster.map((student) => ({ identity: 'student:' + student.userId, name: student.name, isSpeaking: false, trackPublications: new Map() })), []);
  const sessionContext = React.useMemo(() => ({ sessionId: 'classroom-local-fixture', sessionType: 'group_circle', planKey: 'focused', duration: 45, title: 'Local integrated classroom', teacherName: 'معلم الاختبار', roster }), []);
  const initialState = React.useMemo(() => (${JSON.stringify(canonicalState)}), []);
  return h(React.Fragment, null,
    h('aside', { style: { position: 'fixed', left: 0, bottom: 0, zIndex: 1, fontSize: '10px' } },
      h('output', { 'data-testid': 'stage-disconnects' }, String(disconnects)),
      h('output', { 'data-testid': 'stage-exits' }, String(exits)),
      h('output', { 'data-testid': 'stage-connection' }, room.state),
      h('output', { 'data-testid': 'stage-active-child' }, activeChildId),
      h('output', { 'data-testid': 'stage-exit-route' }, exitRoute)),
    h(ClassroomStageCore, {
      room, isHost: isTeacher, isObserver: isGuardian, isChildParticipant: isSharedDevice,
      hasLiveKitMedia: false, currentUserId: isTeacher ? 'local-teacher' : isGuardian ? 'local-guardian' : isSharedDevice ? '' : roster[0].userId,
      asStudentId: isSharedDevice ? activeChildId : '', activeChildId: isSharedDevice ? activeChildId : '',
      sharedChildren, onSelectActiveChild: setSelectedSharedChildId,
      participantName: isTeacher ? 'معلم الاختبار' : isGuardian ? 'ولي الأمر' : roster[0].name,
      roomId: 'classroom-local-room', sessionContext, initialServerState: initialState,
      authTokenOverride: 'local-stage-fixture', participants,
      onEndAndEvaluate: async () => setExits((count) => count + 1),
      onBackToDashboard: isSharedDevice ? () => {
        const path = buildGuardianDashboardPath({ activeChildId, asStudent: asStudentParam, locale: 'ar' });
        window.history.pushState({}, '', path);
        setExitRoute(path);
      } : undefined,
    }));
}
function Fixture() {
  const [activeMenu, setActiveMenu] = React.useState('');
  const [harvestOpen, setHarvestOpen] = React.useState(false);
  const [completed, setCompleted] = React.useState(false);
  const [font, setFont] = React.useState('normal');
  const [tone, setTone] = React.useState('auto');
  window.classroomFixture = { openMenu: setActiveMenu };
  const openHarvest = () => setHarvestOpen(true);
  return h(React.Fragment, null,
    h('main', { style: { padding: '16px' } },
      h('h1', null, 'Local classroom component acceptance'),
      ...['mushaf', 'tools', 'circle'].map((menu) => h('button', { key: menu, 'data-testid': 'open-' + menu, onClick: () => setActiveMenu(menu), style: { margin: '8px', padding: '12px' } }, menu)),
      h('button', { 'data-testid': 'open-harvest', onClick: openHarvest }, 'Open Harvest'),
      h('output', { 'data-testid': 'completed' }, String(completed))),
    h(Drawer, { activeMenu, onClose: () => setActiveMenu(''), roomProfile: profile, isHost: true, rosterStudents: roster, canOpenHarvest: true, onOpenHarvest: openHarvest, mushafFontScale: font, learnerSurfaceTone: tone, onChangeFontScale: setFont, onChangeSurfaceTone: setTone }),
    h(Harvest, { isOpen: harvestOpen, onClose: () => setHarvestOpen(false), sessionId: 'classroom-local-fixture', userId: 'local-teacher', sessionType: ${JSON.stringify(trial ? 'trial' : 'group_circle')}, roomProfile: profile, currentSurahName: 'الفاتحة', currentPageNum: 1, visitedPages: pages, pinnedMistakes: emptyArray, rosterStudents: roster, onlineUserIds: online, completedStudentIds: emptyArray, onCompletedInRoom: () => { setCompleted(true); setHarvestOpen(false); } }));
}
createRoot(document.getElementById('root')).render(h(I18nProvider, null, h(ToastProvider, null, h(${stage ? 'StageFixture' : 'Fixture'}))));
</script></body></html>` });
  });
  await page.goto(fixturePath);
  try {
    await expect(stage ? page.locator('.wn-workflow-stepper') : page.getByTestId('open-mushaf')).toBeVisible();
  } catch (error) {
    throw new Error(`${error.message}\nBrowser errors: ${JSON.stringify(errors)}\nBlocked requests: ${JSON.stringify(unexpectedRequests)}`, { cause: error });
  }
  return { requests, errors, unexpectedRequests, quranRequests };
}

async function attachScreenshot(page, testInfo, name) {
  const screenshotPath = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await testInfo.attach(name, { path: screenshotPath, contentType: 'image/png' });
}

test('real drawer adapts to the viewport and keeps content scrollable', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page);
  await page.getByTestId('open-mushaf').click();
  const dialog = page.locator('.wn-adaptive-drawer');
  await expect(dialog).toBeVisible();
  const measurements = await dialog.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const body = element.querySelector('.wn-adaptive-drawer__body');
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight, bodyOverflow: getComputedStyle(body).overflowY };
  });
  expect(measurements.x).toBeGreaterThanOrEqual(-1);
  expect(measurements.right).toBeLessThanOrEqual(measurements.viewportWidth + 1);
  expect(measurements.bottom).toBeLessThanOrEqual(measurements.viewportHeight + 1);
  expect(['auto', 'scroll']).toContain(measurements.bodyOverflow);
  if (testInfo.project.name === 'phone') {
    expect(measurements.width).toBeCloseTo(measurements.viewportWidth, 0);
    expect(measurements.height).toBeLessThanOrEqual(measurements.viewportHeight * 0.68 + 1);
  } else if (testInfo.project.name === 'tablet') {
    expect(measurements.width).toBeCloseTo(376, 0);
    expect(measurements.height).toBeCloseTo(measurements.viewportHeight, 0);
  } else {
    expect(measurements.width).toBeCloseTo(392, 0);
    expect(measurements.y).toBeGreaterThan(0);
  }
  await testInfo.attach('drawer-measurements', { body: JSON.stringify(measurements, null, 2), contentType: 'application/json' });
  await attachScreenshot(page, testInfo, 'responsive-drawer');
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('StageCore wires workflow, dock, menus and Harvest together using local canonical state', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page, { stage: true });
  await expect(page.locator('.wn-crescent-dock')).toBeVisible();
  const menus = page.locator('.wn-menu-trigger[aria-expanded]');
  await expect(menus).toHaveCount(3);
  for (const [index, label] of [ar.live.workflow.menuMushaf, ar.live.workflow.menuTools, ar.live.workflow.menuCircle].entries()) {
    await expect(menus.nth(index)).toHaveAccessibleName(label);
  }
  await expect.poll(() => fixture.quranRequests.length).toBeGreaterThan(0);
  const menuAccessibility = [];
  for (const menu of await menus.all()) menuAccessibility.push(await menu.ariaSnapshot());
  await testInfo.attach('stage-menu-accessibility', { body: JSON.stringify(menuAccessibility, null, 2), contentType: 'application/json' });
  await attachScreenshot(page, testInfo, 'integrated-stage-initial');
  for (const [index, menu] of ['mushaf', 'tools', 'circle'].entries()) {
    await menus.nth(index).click();
    await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(1);
    await expect(page.locator('.wn-adaptive-drawer')).toHaveAttribute('data-menu', menu);
    await expect(menus.nth(index)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(0);
    await expect(menus.nth(index)).toBeFocused();
  }
  const advance = page.locator('.wn-step-advance-btn:visible');
  await advance.click();
  await expect.poll(() => fixture.requests.filter((request) => request.method === 'PATCH' && request.path.endsWith('/state') && request.body?.workflow?.setStepId === 'circle_turns').length).toBe(1);
  const activeStep = page.viewportSize().width < 768 ? page.locator('.wn-step-current-badge') : page.locator('.wn-step-desktop-track .is-active');
  await expect(activeStep).toContainText(ar.live.workflow.steps.circle_turns);
  await menus.nth(2).click();
  await page.locator('.wn-adaptive-drawer .wn-compass-chip.is-gold').click();
  await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(0);
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await attachScreenshot(page, testInfo, 'integrated-stage-harvest');
  await page.keyboard.press('Escape');
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  await expect(page.locator('.wn-workflow-stepper')).toBeVisible();
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('StageCore keeps the mock room connected after teacher end failure and retries without duplicate Harvest saves', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page, { stage: true, endFailures: 1 });
  await page.locator('.wn-crescent-dock .is-leave:visible').click();
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  const savedScore = page.getByRole('button', { name: `${ar.live.workflow.memorizationScore} — ${roster[0].name} 3/5`, exact: true });
  const savedHomework = page.getByRole('textbox', { name: `${ar.live.workflow.nextHomeworkLabel} — ${roster[0].name}`, exact: true });
  await savedScore.click();
  await savedHomework.fill('واجب محفوظ بعد إعادة فتح الحصاد');
  await page.locator('#wn-harvest-group-notes').fill('ملخص الغرفة المجمعة عند تعذر الإنهاء');
  await page.locator('.wn-harvest-submit-btn').click();
  await expect.poll(() => fixture.requests.filter((request) => request.path.endsWith('/live') && request.body?.endSession).length).toBe(1);
  await expect(page.locator('.wn-harvest-submit-btn')).toBeEnabled();
  await expect(page.getByTestId('stage-disconnects')).toHaveText('0');
  await expect(page.getByTestId('stage-exits')).toHaveText('0');
  await expect(page.getByTestId('stage-connection')).toHaveText('connected');
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await expect(page.locator('#wn-harvest-group-notes')).toHaveValue('ملخص الغرفة المجمعة عند تعذر الإنهاء');
  await expect(page.locator('#wn-harvest-group-notes')).toBeDisabled();
  await expect(page.locator('.wn-harvest-panel').getByRole('alert')).toHaveText(/\S/);
  await expect(page.getByRole('button', { name: ar.live.workflow.skipHarvestEndBtn, exact: true })).toHaveCount(0);
  await attachScreenshot(page, testInfo, 'integrated-end-failure-connected');
  await page.getByRole('button', { name: ar.live.workflow.stayInRoomBtn, exact: true }).click();
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  await expect(page.getByTestId('stage-connection')).toHaveText('connected');
  await page.locator('.wn-crescent-dock .is-leave:visible').click();
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await expect(page.locator('#wn-harvest-group-notes')).toHaveValue('ملخص الغرفة المجمعة عند تعذر الإنهاء');
  await expect(page.locator('#wn-harvest-group-notes')).toBeDisabled();
  await expect(savedScore).toHaveAttribute('aria-pressed', 'true');
  await expect(savedScore).toBeDisabled();
  await expect(savedHomework).toHaveValue('واجب محفوظ بعد إعادة فتح الحصاد');
  await expect(savedHomework).toBeDisabled();
  await expect(page.getByRole('button', { name: ar.live.workflow.skipHarvestEndBtn, exact: true })).toHaveCount(0);
  await attachScreenshot(page, testInfo, 'integrated-saved-harvest-reopened');
  await page.locator('.wn-harvest-submit-btn').click();
  await expect(page.getByTestId('stage-disconnects')).toHaveText('1');
  await expect(page.getByTestId('stage-exits')).toHaveText('1');
  await expect(page.getByTestId('stage-connection')).toHaveText('disconnected');
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  for (const endpoint of ['attendance', 'complete', 'report']) {
    expect(fixture.requests.filter((request) => request.path.endsWith('/' + endpoint))).toHaveLength(1);
  }
  expect(fixture.requests.filter((request) => request.path.endsWith('/end'))).toHaveLength(2);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('student stage keeps learner tools available and teacher actions hidden', async ({ page }) => {
  const fixture = await mountClassroomComponents(page, { stage: true, role: 'student' });
  await expect(page.locator('.wn-workflow-stepper')).toBeVisible();
  await expect(page.getByRole('button', { name: ar.live.workflow.menuMushaf, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: ar.live.workflow.menuTools, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: ar.live.workflow.menuCircle, exact: true })).toHaveCount(0);
  await expect(page.locator('.wn-step-advance-btn')).toHaveCount(0);
  await page.getByRole('button', { name: ar.live.workflow.menuMushaf, exact: true }).click();
  await expect(page.locator('.wn-adaptive-drawer')).toHaveAttribute('data-menu', 'mushaf');
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  expect(fixture.requests.filter((request) => request.method === 'PATCH' && request.path.endsWith('/state'))).toEqual([]);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('guardian observer sees the read-only room and cannot open teaching controls', async ({ page }) => {
  const fixture = await mountClassroomComponents(page, { stage: true, role: 'guardian' });
  await expect(page.locator('.observer-banner')).toBeVisible();
  await expect(page.getByRole('button', { name: ar.live.workflow.menuMushaf, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: ar.live.workflow.menuTools, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: ar.live.workflow.menuCircle, exact: true })).toHaveCount(0);
  await expect(page.locator('.wn-step-advance-btn')).toHaveCount(0);
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  expect(fixture.requests.filter((request) => request.method === 'PATCH' && request.path.endsWith('/state'))).toEqual([]);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('shared family device switches the active child without disconnecting the room', async ({ page }) => {
  const fixture = await mountClassroomComponents(page, { stage: true, role: 'family' });
  const firstChild = page.getByRole('button', { name: /التفاعل باسم طالب الاختبار الأول/ });
  const secondChild = page.getByRole('button', { name: /التفاعل باسم طالب الاختبار الثاني/ });
  const familySwitcher = page.locator('[role="region"][aria-label]');
  await expect(familySwitcher).toHaveCount(1);
  await expect(familySwitcher).toBeVisible();
  await expect(firstChild).toHaveAttribute('aria-pressed', 'true');
  await expect(secondChild).toHaveAttribute('aria-pressed', 'false');
  await secondChild.click();
  await expect(secondChild).toHaveAttribute('aria-pressed', 'true');
  await expect(firstChild).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('stage-active-child')).toHaveText(roster[1].userId);
  await expect(page.getByTestId('stage-connection')).toHaveText('connected');
  await expect(page.getByTestId('stage-disconnects')).toHaveText('0');
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('shared family device exits with the switched active child context', async ({ page }) => {
  const fixture = await mountClassroomComponents(page, { stage: true, role: 'family' });
  const firstChild = page.getByRole('button', { name: /التفاعل باسم طالب الاختبار الأول/ });
  const secondChild = page.getByRole('button', { name: /التفاعل باسم طالب الاختبار الثاني/ });
  await expect(firstChild).toHaveAttribute('aria-pressed', 'true');
  await secondChild.click();
  await expect(secondChild).toHaveAttribute('aria-pressed', 'true');
  await expect(firstChild).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('stage-active-child')).toHaveText(roster[1].userId);
  await page.locator('.wn-crescent-dock .is-leave:visible').click();
  await expect(page.getByTestId('stage-exit-route')).toHaveText(`/ar/guardian/dashboard?child=${roster[1].userId}`);
  await expect(page.getByTestId('stage-disconnects')).toHaveText('1');
  await expect(page.getByTestId('stage-connection')).toHaveText('disconnected');
  await expect.poll(() => page.evaluate(() => `${location.pathname}${location.search}`))
    .toBe(`/ar/guardian/dashboard?child=${roster[1].userId}`);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('Harvest exposes pupil-specific attendance, scoring and homework states to assistive technology', async ({ page }, testInfo) => {
  await mountClassroomComponents(page, { stage: true });
  await page.locator('.wn-menu-trigger[aria-expanded]').nth(2).click();
  await page.locator('.wn-adaptive-drawer .wn-compass-chip.is-gold').click();
  const dialog = page.locator('.wn-harvest-panel');
  await expect(dialog).toBeVisible();
  const firstAttendance = page.getByRole('button', { name: `${roster[0].name}: ${ar.live.workflow.attendedPill}`, exact: true });
  await expect(firstAttendance).toHaveAttribute('aria-pressed', 'true');
  await firstAttendance.click();
  await expect(page.getByRole('button', { name: `${roster[0].name}: ${ar.live.workflow.absentPill}`, exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: `${roster[0].name}: ${ar.live.workflow.absentPill}`, exact: true }).click();
  await expect(firstAttendance).toHaveAttribute('aria-pressed', 'true');
  const score = page.getByRole('button', { name: `${ar.live.workflow.memorizationScore} — ${roster[0].name} 5/5`, exact: true });
  await expect(score).toHaveAttribute('aria-pressed', 'true');
  const lowerScore = page.getByRole('button', { name: `${ar.live.workflow.memorizationScore} — ${roster[0].name} 3/5`, exact: true });
  await lowerScore.click();
  await expect(lowerScore).toHaveAttribute('aria-pressed', 'true');
  await expect(score).toHaveAttribute('aria-pressed', 'false');
  const homework = page.getByRole('textbox', { name: `${ar.live.workflow.nextHomeworkLabel} — ${roster[0].name}`, exact: true });
  await homework.fill('مراجعة محلية للاختبار');
  await expect(homework).toHaveValue('مراجعة محلية للاختبار');
  const controls = await dialog.locator('button[aria-pressed]').evaluateAll((buttons) => buttons.map((button) => ({ name: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed') })));
  await testInfo.attach('harvest-accessibility-controls', { body: JSON.stringify(controls, null, 2), contentType: 'application/json' });
  const focusables = dialog.locator('button:visible:not([disabled]), input:visible:not([disabled]), select:visible:not([disabled]), textarea:visible:not([disabled]), a[href]:visible, [tabindex]:visible:not([tabindex="-1"])');
  await focusables.first().focus();
  await focusables.first().press('Shift+Tab');
  await expect(focusables.last()).toBeFocused();
  await focusables.last().press('Tab');
  await expect(focusables.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.wn-workflow-stepper')).toBeVisible();
});

test('trial placement announces the selected level and track and traps keyboard focus', async ({ page }) => {
  await mountClassroomComponents(page, { trial: true });
  const trigger = page.getByTestId('open-harvest');
  await trigger.click();
  const dialog = page.locator('.wn-harvest-panel');
  const beginner = dialog.getByRole('button', { name: ar.live.workflow.levels.beginner, exact: true });
  const advanced = dialog.getByRole('button', { name: ar.live.workflow.levels.advanced, exact: true });
  await expect(beginner).toHaveAttribute('aria-pressed', 'true');
  await advanced.click();
  await expect(advanced).toHaveAttribute('aria-pressed', 'true');
  await expect(beginner).toHaveAttribute('aria-pressed', 'false');
  const memorization = dialog.getByRole('button', { name: ar.live.workflow.tracks.memorization, exact: true });
  const children = dialog.getByRole('button', { name: ar.live.workflow.tracks.kids_foundation, exact: true });
  await expect(memorization).toHaveAttribute('aria-pressed', 'true');
  await children.click();
  await expect(children).toHaveAttribute('aria-pressed', 'true');
  await expect(memorization).toHaveAttribute('aria-pressed', 'false');
  const buttons = dialog.locator('button:visible:not([disabled])');
  await buttons.first().focus();
  await buttons.first().press('Shift+Tab');
  await expect(buttons.last()).toBeFocused();
  await buttons.last().press('Tab');
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

if (process.env.CLASSROOM_AXE_SCRIPT) {
  test('ad hoc axe-core scan records StageCore, drawer and Harvest findings', async ({ page }, testInfo) => {
    const fixture = await mountClassroomComponents(page, { stage: true });
    await page.addScriptTag({ path: process.env.CLASSROOM_AXE_SCRIPT });
    const scans = [];
    const scan = async (surface, open) => {
      if (open) await open();
      const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
      scans.push({ surface, violations: result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, nodes: nodes.map(({ target, failureSummary, html }) => ({ target, failureSummary, html })) })), passes: result.passes.length, incomplete: result.incomplete.map(({ id, impact, help }) => ({ id, impact, help })) });
      await attachScreenshot(page, testInfo, `axe-${surface}`);
    };
    await scan('full-stage', async () => expect(page.locator('.wn-workflow-stepper')).toBeVisible());
    await scan('drawer', () => page.locator('.wn-menu-trigger[aria-expanded]').first().click());
    await scan('harvest', async () => {
      await page.keyboard.press('Escape');
      await page.locator('.wn-menu-trigger[aria-expanded]').nth(2).click();
      await page.locator('.wn-adaptive-drawer .wn-compass-chip.is-gold').click();
      await expect(page.locator('.wn-harvest-panel')).toBeVisible();
    });
    const scanPath = testInfo.outputPath('axe-core-local-scan.json');
    await writeFile(scanPath, JSON.stringify({ axeVersion: await page.evaluate(() => window.axe.version), source: 'mounted local components with mocked APIs/Quran data; not a compliance certification', scans }, null, 2));
    await testInfo.attach('axe-core-local-scan', { path: scanPath, contentType: 'application/json' });
    expect(fixture.errors).toEqual([]);
    expect(fixture.unexpectedRequests).toEqual([]);
  });
}

test('keyboard focus remains in the drawer and Escape restores its trigger', async ({ page }) => {
  await mountClassroomComponents(page);
  const trigger = page.getByTestId('open-mushaf');
  await trigger.focus();
  await trigger.press('Enter');
  const dialog = page.locator('.wn-adaptive-drawer');
  const focusables = dialog.locator('button:visible:not([disabled]), input:visible:not([disabled]), select:visible:not([disabled]), textarea:visible:not([disabled]), a[href]:visible, [tabindex]:visible:not([tabindex="-1"])');
  await expect(focusables.first()).toBeFocused();
  await focusables.first().press('Shift+Tab');
  await expect(focusables.last()).toBeFocused();
  await focusables.last().press('Tab');
  await expect(focusables.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('a controlled active-menu replacement renders only one actual drawer', async ({ page }) => {
  await mountClassroomComponents(page);
  await page.getByTestId('open-mushaf').click();
  await page.evaluate(() => window.classroomFixture.openMenu('tools'));
  await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(1);
  await expect(page.locator('.wn-adaptive-drawer')).toHaveAttribute('data-menu', 'tools');
  await page.evaluate(() => window.classroomFixture.openMenu('circle'));
  await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(1);
  await expect(page.locator('.wn-adaptive-drawer')).toHaveAttribute('data-menu', 'circle');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('circle action opens real Harvest, whose fields and submit remain reachable', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page);
  await page.getByTestId('open-circle').click();
  await page.locator('.wn-adaptive-drawer .wn-compass-chip.is-gold').click();
  await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(0);
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await page.locator('#wn-harvest-group-notes').fill('ملخص قبول محلي');
  const submit = page.locator('.wn-harvest-submit-btn');
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport();
  const overflow = await page.locator('.wn-harvest-panel').evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth, rect: element.getBoundingClientRect().toJSON(), width: innerWidth, height: innerHeight }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
  expect(overflow.rect.left).toBeGreaterThanOrEqual(-1);
  expect(overflow.rect.right).toBeLessThanOrEqual(overflow.width + 1);
  await attachScreenshot(page, testInfo, 'harvest-modal');
  await submit.click();
  await expect(page.getByTestId('completed')).toHaveText('true');
  expect(fixture.requests.filter((request) => request.path.endsWith('/report'))).toHaveLength(1);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('report failure keeps Harvest open and retry sends reports without repeating completion', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page, { reportFailures: 1 });
  await page.getByTestId('open-harvest').click();
  await page.locator('#wn-harvest-group-notes').fill('احتفظ بهذه الملاحظة عند فشل الحفظ');
  await page.locator('.wn-harvest-submit-btn').click();
  await expect(page.getByText('LOCAL_REPORT_RETRY_REQUIRED', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await expect(page.getByTestId('completed')).toHaveText('false');
  await expect(page.locator('#wn-harvest-group-notes')).toHaveValue('احتفظ بهذه الملاحظة عند فشل الحفظ');
  await attachScreenshot(page, testInfo, 'report-retry');
  await page.locator('.wn-harvest-submit-btn').click();
  await expect(page.getByTestId('completed')).toHaveText('true');
  expect(fixture.requests.filter((request) => request.path.endsWith('/report'))).toHaveLength(2);
  expect(fixture.requests.filter((request) => request.path.endsWith('/attendance'))).toHaveLength(1);
  expect(fixture.requests.filter((request) => request.path.endsWith('/complete'))).toHaveLength(1);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('Harvest draft survives page reload and clears only after confirmed save', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page);
  const draftKey = 'wn_harvest_draft:v1:local-teacher:classroom-local-fixture';
  const notes = 'مسودة الحصاد تنجو من إعادة التحميل';
  const homework = 'واجب محفوظ بعد إعادة التحميل';
  await page.getByTestId('open-harvest').click();
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await page.locator('#wn-harvest-group-notes').fill(notes);
  await page.getByRole('button', { name: `${roster[1].name}: ${ar.live.workflow.attendedPill}`, exact: true }).click();
  await page.getByRole('button', { name: `${ar.live.workflow.memorizationScore} — ${roster[0].name} 3/5`, exact: true }).click();
  await page.getByRole('textbox', { name: `${ar.live.workflow.nextHomeworkLabel} — ${roster[0].name}`, exact: true }).fill(homework);
  await expect.poll(() => page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).draft.overallNotes : null;
  }, draftKey)).toBe(notes);
  await attachScreenshot(page, testInfo, 'harvest-draft-before-reload');

  await page.reload();
  await expect(page.getByTestId('open-harvest')).toBeVisible();
  await expect(page.locator('.wn-harvest-panel')).toHaveCount(0);
  await page.getByTestId('open-harvest').click();
  await expect(page.locator('.wn-harvest-panel')).toBeVisible();
  await expect(page.locator('#wn-harvest-group-notes')).toHaveValue(notes);
  await expect(page.getByRole('button', { name: `${roster[1].name}: ${ar.live.workflow.absentPill}`, exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: `${ar.live.workflow.memorizationScore} — ${roster[0].name} 3/5`, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name: `${ar.live.workflow.nextHomeworkLabel} — ${roster[0].name}`, exact: true })).toHaveValue(homework);
  await attachScreenshot(page, testInfo, 'harvest-draft-restored-after-reload');

  await page.locator('.wn-harvest-submit-btn').click();
  await expect(page.getByTestId('completed')).toHaveText('true');
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), draftKey)).toBeNull();
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('all-absent attendance is preserved and cannot fabricate a completion', async ({ page }) => {
  const fixture = await mountClassroomComponents(page);
  await page.getByTestId('open-harvest').click();
  await page.getByRole('button', { name: /حاضر ✓$/ }).first().click();
  await page.getByRole('button', { name: /حاضر ✓$/ }).first().click();
  await page.locator('.wn-harvest-submit-btn').click();
  await expect.poll(() => fixture.requests.filter((request) => request.path.endsWith('/attendance')).length).toBe(1);
  await expect(page.locator('.wn-harvest-submit-btn')).toBeEnabled();
  await expect(page.getByTestId('completed')).toHaveText('false');
  const savedAttendance = fixture.requests.find((request) => request.path.endsWith('/attendance'));
  expect(savedAttendance.body.records.map((record) => record.status)).toEqual(['absent', 'absent']);
  expect(fixture.requests.filter((request) => /\/(complete|report)$/.test(request.path))).toEqual([]);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('US-008 state PATCH 503 keeps the action drawer open with a truthful error and retry succeeds', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page, { stage: true, patchFailures: 1 });
  const menus = page.locator('.wn-menu-trigger[aria-expanded]');
  await menus.nth(1).click();
  const drawer = page.locator('.wn-adaptive-drawer');
  await expect(drawer).toHaveAttribute('data-menu', 'tools');
  await drawer.locator('.wn-compass-card').first().click();
  const drawerError = drawer.getByTestId('drawer-action-error');
  await expect(drawerError).toBeVisible();
  await expect(drawerError).toContainText(ar.live.room.actionUnavailable);
  await expect(drawer).toBeVisible();
  await expect(page.locator('.wn-substage-shell')).toHaveCount(0);
  const statePatches = () => fixture.requests.filter((request) => request.method === 'PATCH' && request.path.endsWith('/state'));
  await expect.poll(() => statePatches().length).toBe(1);
  expect(statePatches()[0].body.controls.activeStageTab).toBe('whiteboard');
  await attachScreenshot(page, testInfo, 'state-503-drawer-open');
  await drawerError.getByRole('button', { name: ar.common.retry, exact: true }).click();
  await expect.poll(() => statePatches().length).toBe(2);
  await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(0);
  await expect(page.locator('.wn-substage-shell')).toBeVisible();
  await expect(page.getByTestId('drawer-action-error')).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});

test('US-018 reviewing a student board sends stamp and eraser mutations to that board', async ({ page }, testInfo) => {
  const fixture = await mountClassroomComponents(page, { stage: true, reviewBoard: true });
  await page.locator('.wn-menu-trigger[aria-expanded]').nth(1).click();
  await page.locator('.wn-adaptive-drawer .wn-compass-card').first().click();
  await expect(page.locator('.wn-substage-shell')).toBeVisible();
  await expect(page.locator('.wn-adaptive-drawer')).toHaveCount(0);
  const showcase = page.getByRole('button', { name: ar.live.whiteboard.showcaseBoardBtn, exact: true }).first();
  await expect(showcase).toBeVisible();
  await showcase.click();
  const whiteboardPatches = () => fixture.requests.filter(
    (request) => request.method === 'PATCH' && request.path.endsWith('/state') && request.body?.whiteboard
  );
  await expect.poll(() => whiteboardPatches().some(
    (request) => request.body.whiteboard.featuredStudentId === roster[0].userId
  )).toBe(true);
  await expect(page.getByText(
    ar.live.whiteboard.reviewingStudentBanner.replace('{name}', roster[0].name),
    { exact: true }
  )).toBeVisible();

  const toolsToggle = page.locator('.wn-substage-body button[aria-expanded]');
  if (await toolsToggle.isVisible().catch(() => false)) {
    await toolsToggle.click();
  }
  const surface = page.locator('.wn-substage-body svg[viewBox="0 0 1000 600"]').first();
  await expect(surface).toBeVisible();
  await surface.scrollIntoViewIfNeeded();

  await page.getByRole('button', { name: ar.live.whiteboard.stamps.fatha, exact: true }).click();
  const box = await surface.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.45);
  await expect.poll(() => whiteboardPatches().some(
    (request) => request.body.whiteboard.addStamp
      && request.body.whiteboard.targetStudentBoardId === roster[0].userId
  )).toBe(true);
  const addPatch = whiteboardPatches().find((request) => request.body.whiteboard.addStamp);
  expect(addPatch.body.whiteboard.targetStudentBoardId).toBe(roster[0].userId);
  expect(addPatch.body.whiteboard.targetStudentName).toBe(roster[0].name);

  await expect(page.getByTestId('whiteboard-action-error')).toHaveCount(0);
  await page.getByRole('button', { name: ar.live.whiteboard.eraserTitle, exact: true }).click();
  const studentStamp = surface.locator('g').filter({ hasText: 'ُ' }).first();
  await expect(studentStamp).toBeVisible();
  await studentStamp.click();
  await expect.poll(() => whiteboardPatches().some(
    (request) => request.body.whiteboard.removeStampId === 'student-damma'
      && request.body.whiteboard.targetStudentBoardId === roster[0].userId
  )).toBe(true);
  const removePatch = whiteboardPatches().find((request) => request.body.whiteboard.removeStampId);
  expect(removePatch.body.whiteboard.targetStudentBoardId).toBe(roster[0].userId);
  for (const request of whiteboardPatches()) {
    if (request.body.whiteboard.addStamp || request.body.whiteboard.removeStampId) {
      expect(request.body.whiteboard.targetStudentBoardId).toBe(roster[0].userId);
    }
  }
  await attachScreenshot(page, testInfo, 'review-board-targeted-stamp-eraser');
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpectedRequests).toEqual([]);
});
