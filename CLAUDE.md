# 餘白 (yeobaek)

Web app that fits photos and videos to Instagram's post ratios by adding margin instead of cropping. Static files, no server; everything runs on the device. What each file does and how output quality works: README.md.

## Design

- The UI explains itself through shape, position and direct manipulation: ratio buttons show the ratio's shape, the picture is dragged into place, a selected swatch is tapped again to adjust it. No text that describes what a control does or how the app works inside; labels carry only values (`4:5`, `1080 × 1350`) and verbs (`선택`, `다음`, `공유`).
- Each decision is judged by "is this easier to use?" first. Minimal, with nothing of the generic AI-generated look: no gradients or glass as decoration, no emoji or sparkle badges, no "AI 추천" labels (the recommended swatch is simply first), no hero copy.
- The flow follows posting on Instagram: pick several items, then an editor where swiping changes the item and the thumbnail strip reorders by drag (hold, drag, drop; drag onto the trash to remove).
- Visual finish follows the `ui-finish` skill; tokens are at the top of `css/app.css`.

Source: user, 2026-12-14: "앱 디자인은 미니멀했으면 좋겠고, ai slop 기를 최대한 ui/ux에서 없앴으면 좋겠어."; "실제 인스타 피드를 올리는 과정이랑 비슷하게 사진,영상들을 여러개 선택한 후 편집화면으로 들어갈 수 있게 해. 파일 전환은 넘기기로, 순서도 거기서 드래그앤드롭으로 바꿀 수 있게."; "UI/UX는 이게 편할까?를 위주로 해."; "내부 동작을 UI, 외부의 타이포로 구구절절설명하는 식의 디자인을 경계해. 말로 풀어서 설명하는 UI/UX/디자인보다, 그런 설명 없이 직관적으로 이해가능하고 편한 디자인을 추구해."

## Quality

- The `원본` output never resamples or re-encodes the source picture: JPEG sources go through the lossless margin in `js/export/jpeg.js` (source DCT blocks copied unchanged), other photos are copied pixel for pixel. Any change to `jpeg.js` passes `node tests/run.mjs` before it ships; the test checks coefficient identity and decodes every output with libjpeg.
- The editor preview and the export draw margins with the same renderer (`paintBackground` in `js/background.js`), so the file shows what the editor showed.

Source: user, 2026-12-14: "편집과정에서 화질저하는 아예 없었으면 좋겠고, 더해지는 여백의 색?도 자유롭게 정할 수 있고, 앱 자체에서도 단색뿐만 아닌 배경(블러처리된?)을 자동으로 심미적으로 추천할 수 있게 했으면 좋겠어."

## Structure

- Ratios, placement and output sizes live only in `js/geometry.js`; margin analysis, suggestions and rendering only in `js/background.js`. Instagram facts in code and documents carry a key from `sources.md`.

## Deploy

- Public repository `OKJOIZJ/yeobaek`; GitHub Pages serves the root of `main`, so a push is a release. It is marked `"autosync": false` in `C:\Projects\projects.json`: commit and push when the user asks.

Source: user, 2026-12-14: "2. 깃헙 페이지스로 해."
