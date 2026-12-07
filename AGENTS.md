# Autopilot — أكاديمية وَحْيٌ وَنَمَاء

> اقرأ `ROADMAP.md` و`docs/T07_LAUNCH_READINESS.md` أولاً.

## قواعد ثابتة

- المصدر الفعلي: root `src/` + `backend/`.
- لا تطوير production داخل `platform/`.
- كل تغيير على branch/PR مع CI قبل الدمج.
- لا تعتبر service configured = service verified.
- لا تضبط أي `*_E2E_VERIFIED=true` بدون اختبار حقيقي مسجل.
- لا تعرض secret values في health/readiness APIs أو logs.

## الطابور النشط

| المهمة | الحالة |
|---|---|
| T01 Production readiness | ✅ |
| T02 Security/auth | ✅ |
| T03 Testing/data safeguarding | ✅ |
| T04 UX/routes/locales | ✅ |
| T05 File lifecycle E2E | ✅ |
| T06.1 Payment integrity | ✅ |
| T06.2 Paymob code | ✅ retained as optional future gateway |
| T06.3 Manual payment approval | 🟡 implementation / E2E |
| **T07.1 Launch readiness gate** | ✅ |
| T07.2 External-service closure | 🟡 active |
| T07.3 GO/NO-GO | ⏳ |
| **T08 Family-first guardian experience** | 🟡 code + automated tests ✅, device/LiveKit E2E ⏳ |

## Definition of public launch

Public launch requires both:

- `GET /api/readiness` → HTTP 200 + `ready: true`
- `GET /api/launch-readiness` → HTTP 200 + `ready: true`
