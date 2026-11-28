# L-Escanor Phase 1

## Goal

Deliver a working first version today: a single-screen AI chat that visibly demonstrates L-Escanor’s “minimum necessary intelligence” principle and answers in a proud, commanding, solar-themed voice inspired by the Lion’s Sin of Pride.

## What will be built

- A polished L-Escanor chat workspace with separate conversation threads and dedicated thread URLs.
- A bold solar identity with gold, charcoal, ivory, and crimson accents; strong display typography; subtle sunrise motion.
- A compact routing rail showing which inference level handled each request.
- Working local Level 0 handling for basic arithmetic and common unit conversions without an AI call.
- AI fallback for questions Level 0 cannot answer, with deep reasoning and responses in L-Escanor’s intensely proud, commanding persona.
- A result summary for each answer: selected level, estimated tokens avoided, latency, and confidence.
- Clear empty, thinking, response, and error states, plus example prompts.
- Browser-saved threads and messages, with new, switch, rename, and delete actions.
- Mobile and desktop layouts.

## Persona guardrails

- Highly intelligent, confident, regal, theatrical, direct, and protective; proud without belittling the user.
- Uses original solar/pride-flavored language rather than copying dialogue or claiming to literally be the copyrighted character.
- Accuracy and safety override personality; uncertainty is stated clearly.

## Technical details

- Use Lovable Cloud for secure server-side AI calls; no keys in the browser.
- Use the existing TanStack Start app and semantic design tokens.
- Implement deterministic routing in a small testable module, then call the AI only as fallback.
- Keep Phase 1 intentionally narrow: no accounts or cloud-synced history, database analytics, semantic cache, provider marketplace, or OpenAI-compatible public API yet.
- Add route metadata and verify the finished experience in desktop and mobile sizes.
