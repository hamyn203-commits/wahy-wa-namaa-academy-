'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const teacherPortfolioRouter = require('../routes/teacherPortfolio');

test('buildMotionGraphicPrompt enforces strict female zero-face privacy, Wahy Wa Namaa palette, kinetic motion, and embeds exact script', () => {
  const prompt = teacherPortfolioRouter.buildMotionGraphicPrompt({
    teacherName: 'هاجر وليد عبد العزيز',
    gender: 'female',
    title: 'تعريف المعلمة هاجر',
    scriptText: 'السلام عليكم ورحمة الله وبركاته أهل الخير والعطاء، أنا المعلمة هاجر وليد.',
    riwayah: 'حفص عن عاصم',
  });

  assert.match(prompt, /STRICT PRIVACY: ZERO human faces, ZERO silhouettes/i);
  assert.match(prompt, /NO static slides/i);
  assert.match(prompt, /#041E16/);
  assert.match(prompt, /#C8A04B/);
  assert.match(prompt, /المعلّمة هاجر وليد عبد العزيز/);
  assert.match(prompt, /أهل الخير والعطاء/);
  assert.match(prompt, /حفص عن عاصم/);
});

test('buildMotionGraphicPrompt adapts honorific cleanly for male scholars without breaking kinetic rules', () => {
  const prompt = teacherPortfolioRouter.buildMotionGraphicPrompt({
    teacherName: 'عبد الرحمن محمد',
    gender: 'male',
    title: 'منهج التجويد العملي',
    scriptText: 'نبدأ معك بتصحيح الفاتحة ومخارج الحروف خطوة بخطوة.',
  });

  assert.match(prompt, /المعلّم عبد الرحمن محمد/);
  assert.doesNotMatch(prompt, /STRICT PRIVACY: ZERO human faces/);
  assert.match(prompt, /نبدأ معك بتصحيح الفاتحة/);
});
