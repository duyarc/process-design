---
version: 1.0
name: Master UI/UX Design System
---

# Master UI/UX Design System

This document is the **single source of truth** for the visual design language of the platform. All agents and developers MUST consult this file before creating or modifying UI components.

| Field | Value |
|---|---|
| **Verified At Commit** | (2026-12-10) — Seamless tree-group row modifiers (`.dashboard-tree-row--expanded`, `.dashboard-form-subrow--seamless`), unified `.dashboard-toolbar-query` (`--embedded`), `.dashboard-toolbar-filter-*` portal popover & active chip, calm `.dashboard-toolbar-trash-btn`, and universal `.toolbar-create-btn--accent` in `src/index.css`; `.signin-card input.signin-input` specificity `(0,2,1)`, upright placeholder, and `--component-radius` (`4px`) parity across Sign-In controls verified against source |

## 1. Design Principles

The visual system is designed to convey **Executive Trustworthiness** and **Premium Digital Craftsmanship**. It blends high-contrast readability with a tactile, skeuomorphic feel, inspired by high-quality paper reports and frosted glass elements.

### Core Vibe
- **Cream & Charcoal Base:** The app avoids harsh stark-white interfaces, using a soft cream background (`--neutral-bg: #f6f4f0`) to replicate executive document cardstock.
- **Glassmorphism:** Elements like headers use transparent backdrops with a blur filter (`backdrop-filter: blur(12px)`) to float elegantly over the canvas background.
- **Teal Focus:** Teal gradients (`--primary` and `--secondary`) act as the primary interactive signal, used for highlights, CTA buttons, and focus states.

### 1.1 Triết lý Thiết kế Tối giản (Subtraction Design Mantra) & ASCII Wireframing

#### Triết lý nền tảng (Subtraction Design Mantra)
> *"Mọi phần tử xuất hiện trên màn hình bắt buộc phải có một mục đích cụ thể và thiết yếu. Nếu có thể lược bỏ hoặc gộp lại mà không làm mất tính năng, hãy lược bỏ."*
Mọi phần tử không trực tiếp phục vụ một quyết định hoặc một hành động cụ thể của người dùng đều bị coi là nhiễu thị giác cần phải cắt tỉa.

#### Bộ 3 Câu hỏi Chất vấn Cốt tử (The 3 Crucial Audit Questions)
Mọi phần tử trên bản phác thảo phải vượt qua 3 câu hỏi chất vấn gắt gao sau:
1. **Mục đích & Hành vi thiết yếu (Purpose & Essentiality):**
   - *Câu hỏi:* Phần tử này giải quyết quyết định hoặc hành động cụ thể nào của người dùng?
   - *Nguyên tắc:* Nếu phần tử chỉ hiển thị "cho có", "cho đủ thông tin kỹ thuật" mà không dẫn tới bất kỳ hành vi hay quyết định tiếp theo nào ➔ **Loại bỏ ngay**.
2. **Mức độ chi tiết vừa đủ (Chống Over-detailed / Over-engineering):**
   - *Câu hỏi:* Mức độ chi tiết của thông tin có thực sự cần thiết trong bối cảnh sử dụng thực tế không?
   - *Nguyên tắc:* Loại bỏ mọi dữ liệu kỹ thuật thứ cấp, số liệu đếm lặp thừa thãi, hoặc các bộ lọc/phân loại phức tạp khi quy mô dữ liệu thực tế không đòi hỏi.
3. **Tận dụng Hành động Mặc định Tự nhiên (Natural Affordance):**
   - *Câu hỏi:* Có thể tận dụng tương tác trực tiếp tự nhiên của người dùng trên khối phần tử thay vì tạo thêm nút bấm, khối phụ hoặc nhãn giải thích không?
   - *Nguyên tắc:* Ưu tiên click trực tiếp vào khối thông tin/thẻ để mở chi tiết; ẩn các thao tác nguy hiểm/ít dùng vào ngữ cảnh tương tác (menu/hover) thay vì bày sẵn ra giao diện chính.

#### 4 Tiêu chuẩn Thiết kế Tối giản (Minimalist Criteria)
1. **Loại bỏ triệt để yếu tố trang trí thừa:** Không dùng hiệu ứng gradient màu mè, đổ bóng rườm rà, icon vô nghĩa không mang giá trị điều hướng, không lặp lại huy hiệu (badges) không cần thiết.
2. **Tỷ lệ Tín hiệu trên Nhiễu cao (High Signal-to-Noise Ratio):** Ưu tiên khoảng trắng (whitespace) thoáng đãng để dẫn dắt tầm mắt; phân cấp thị giác bằng kích thước và độ đậm của kiểu chữ (typography hierarchy) và độ tương phản tự nhiên, không dùng màu sắc lòe loẹt.
3. **Gộp và Tối giản hóa:** Tận dụng placeholder, inline feedback, và trạng thái tương tác tự nhiên thay vì tạo thêm các khối giao diện phụ trợ hay văn bản giải thích dài dòng.
4. **Quy tắc Cấm rác UI (Zero UI Garbage Blacklist):** Tuyệt đối cấm các câu chữ hướng dẫn thao tác thừa thãi ("Bấm vào đây để...", "Nhấp..."), tooltip hành vi rườm rà (`title="Nhấp để..."`) và các icon chỉ báo tự chế vô nghĩa.

#### Phương pháp Nghiệm thu Phản biện trên Artifact Plan
Kết quả phản biện bắt buộc phải được thể hiện trên giấy trắng mực đen trong Artifact Implementation Plan tại Giai đoạn 1:
1. **Bảng Thẩm định Phản biện Phần tử UI:**
   | Phần tử UI | Mục đích sử dụng thực tế | Điểm thiết yếu (/10) | Quyết định phản biện |
   |---|---|---|---|
   | Tên khối/nút/trường | Người dùng dùng để làm gì? | 1 - 10 | Giữ lại / Loại bỏ / Gộp vào [X] |
   *(Các phần tử có điểm thiết yếu < 7/10 bắt buộc phải đưa vào diện loại bỏ hoặc gộp).*
2. **ASCII Wireframe 2 Phiên bản (Bản Hiện tại vs. Bản Dự kiến Chỉnh sửa):** Thay thế toàn bộ mockup UI bằng ASCII Wireframe đối chiếu trực quan (Before vs. After) trước khi trình người dùng phê duyệt `Proceed`.

---

## 2. Global CSS Variables (Design Tokens)

These variables are defined in `src/index.css` under `:root`. Do **not** use hardcoded hex colors or arbitrary pixel values in components. Always use these `var(--name)` tokens.

### Colors
| Token | Value | Role |
|---|---|---|
| `--primary` | `#10a3a3` | Teal Brand Color (Main interactive color) |
| `--secondary` | `#0d9488` | Darker Teal Accent (Hover states, gradients) |
| `--neutral-bg` | `#f6f4f0` | Warm cream canvas background |
| `--neutral-card` | `#ffffff` | Solid white for cards/panels |
| `--neutral-border` | `rgba(0, 0, 0, 0.08)` | Subtle border for dividers |
| `--text-primary` | `#1f2937` | Charcoal for high legibility |
| `--text-secondary` | `#4b5563` | Slate gray for subtitles |
| `--text-muted` | `#8c939d` | Light gray for placeholders |
| `--warning` | `#d97706` | Orange-gold warning |
| `--danger` | `#dc2626` | Dark red alert |

### Typography
- **Font Family:** 'Be Vietnam Pro', sans-serif

### Spacing & Radii
| Token | Value | Role |
|---|---|---|
| `--container-radius` | `16px` | Large containers, modals |
| `--card-radius` | `8px` | Standard cards (`.paper-card`) |
| `--component-radius` | `4px` | Sharp curves for buttons and inputs |

### Shadows & Gradients
| Token | Role |
|---|---|
| `--shadow-sm` | Subtle elevation for buttons and headers |
| `--shadow-md` | Standard elevation for cards |
| `--shadow-lg` | High elevation for popups/modals |
| `--border-focus` | `rgba(16, 163, 163, 0.5)` (Teal glow ring for inputs) |
| `--primary-gradient` | `linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)` |

---

## 3. Core Utility Classes

All structural UI elements should be built using these standard classes defined in `index.css`.

### Layout
- `.app-container`: Main wrapper (`min-height: 100vh`, flex column).
- `.app-header`: Glassmorphic sticky top navigation bar.
- `.main-content`: Content wrapper (`max-width: 1600px`, centered, padded).
- `.grid-2`: Responsive 2-column grid (`1fr 1fr` on desktop, `1fr` on mobile).
- `.process-studio-body`, `.process-studio-sidebar` (`--left`, `--right`): Flex 3-pane studio workspace with collapsible white docked sidebars (`width`/`opacity` transitions on desktop, elevated overlay drawer below `1024px`).

### Cards & Panels
- `.paper-card`: Elevated white card (`--neutral-card`), rounded corners (`--card-radius`), standard shadow (`--shadow-md`), and a subtle hover border effect.
  - Modifier: `.paper-card.accent-teal` adds a top gradient border line.

### Buttons (`.btn`)
All buttons must use the base `.btn` class.
- `.btn-primary`: Uses `--primary-gradient` background. Used for main CTA (e.g., Save, Submit).
- `.btn-secondary`: White background, subtle border, gray text. Used for secondary actions (e.g., Cancel, Back).
- `.btn-danger`: Red (`#ef4444`) background. Used for destructive actions (e.g., Delete).
- `.btn-outline-danger`: White background with red hover states.
- `.btn-sm`: Smaller padding and font size for compact spaces.
- `.toolbar-create-btn` / `.toolbar-create-btn--accent`: Compact `36px × 36px` universal `+` toolbar icon button (`.toolbar-create-btn--accent` tinted teal used consistently across all creation-enabled Dashboard tabs).
- `.dashboard-toolbar-query` (`--embedded`), `.dashboard-toolbar-search`, `.dashboard-toolbar-clear-btn`: Unified integrated search container (`height: 36px`, borderless inner input overridden with `.dashboard-toolbar-query input.dashboard-toolbar-search`) pairing upright placeholders with `Esc`/button clear actions.
- `.dashboard-toolbar-filter-divider`, `.dashboard-toolbar-filter-trigger`, `.dashboard-toolbar-filter-chip*`, `.dashboard-toolbar-filter-popover`, `.dashboard-toolbar-filter-option`: Portal-rendered toolbar filter menu and 1-click active teal filter chip embedded inside `.dashboard-toolbar-query`.
- `.dashboard-toolbar-trash-btn` (`is-active`): Calm `36×36px` transparent Trash icon button.
- `.dashboard-tree-row--expanded`, `.dashboard-form-subrow--seamless`: Borderless `> td` modifiers keeping parent rows and sibling child rows visually grouped until the final row of each group.
- `.dashboard-more-trigger`: Standardized `28×28px` borderless ghost-icon trigger (`opacity: 0.3` at rest, `opacity: 1` on row hover/focus, `var(--neutral-bg)` on hover/open).
- `.master-strip-tab`: Integrated Master Data top-strip tab selector pairing with `.dashboard-more-trigger` to reveal `⋯` cleanly on hover/focus.
- `.master-sticky-add-row` & `.master-sticky-add-btn`: Sticky bottom `+ New` footer row pinned to viewport bottom (`.is-stuck` top shadow while mid-scroll) inside `overflow: clip` `.paper-card` tables.
- `.empty-state-action-link`: Borderless text-level creation trigger for empty data states so no duplicate solid button competes with the top toolbar.
- `.lifecycle-stepper-tray` & `.header-icon-btn` (`--danger`, `--primary`, `--active`): `32px`-tall segmented stepper tray and fixed `32×32px` header utility icon slots (keeping `Print`, `Download`, sidebar toggles, and `Delete`/`⋯` coordinate-locked across authoring and issued views).
- `.process-hover-row` / `.process-hover-reveal`: Row hover/focus-within action reveal with `@media (hover: none) and (any-hover: none)` touch-only fallback.
- `.process-segmented-tray` & `.process-segmented-btn` (`--active`): Neutral `#f1f5f9` segmented toggle tray with elevated white active pill (replaces competing teal button groups inside studio Hero Sheets).
- `.process-draft-ring` & `.process-form-title-btn`: `7px` hollow `--warning` Draft ring and interactive hover-highlighted form title trigger.

### Forms & Inputs
- `.form-group`: Standard vertical spacing for input blocks.
- `.form-label`: Bold, small label text.
- `input[type="text"]`, `input[type="number"]`, `textarea`, `select`: Standardized with white background, subtle inset shadow, and a teal glow on `:focus`.
- `.process-calm-input`: Transparent borderless-at-rest override for `input[type="text"]` and `select` inside dense Workflow and Sign-off rows, revealing subtle border on `:hover` and `--primary` focus ring on `:focus`.
- `input[readonly]`: Automatically styled with a light teal background (`rgba(16, 163, 163, 0.04)`) to denote auto-calculation.

### Tables & Data
- `.table-container`: Responsive wrapper with rounded borders.
- `table`, `th`, `td`: Standardized padding, borders (`--neutral-border`), and typography.
- `.badge`: Pill-shaped status indicator.
  - Modifiers: `.badge-safety` (Red), `.badge-quality` (Blue), `.badge-env` (Green).

---

## 4. Printing Layout Rules

- **Print media (`@media print` in `print.css`):** Always hide headers, sidebars, dashboard navigation controls, and back buttons. Page size is always `A4`; orientation and margins differ per document kind — see §4.1. Reset background images to preserve physical printing ink. Use `page-break-inside: avoid` on charts, score blocks, and domain grids.

### 4.1 Page orientation — two conflicting `@page` rules by design

`print.css` declares `@page { size: A4 landscape }` for the process/BPMN documents, which need the
horizontal room. `PrintBlankForm.tsx` and `PrintFilledForm.tsx` each re-declare `@page { size: A4
portrait; margin: 15mm 15mm 20mm 15mm }` in an inline `<style>`.

`@page` accepts no selector, so the form portals **cannot** scope their override by `.print-doc`.
They win purely on DOM order — same specificity, declared later. Do not move the `@page` block in
`print.css` further down the file, and do not "deduplicate" these two declarations.

### 4.2 Print spacing scale (`.print-doc`)

The vertical rhythm of a printed form has exactly one source: the token block on `.print-doc` in
`print.css`. It sits **outside** `@media print` so the on-screen preview matches paper.

| Token | Value | Role |
|---|---|---|
| `--pw-block-gap` | `16px` | Between two adjacent content blocks |
| `--pw-section-top-gap` | `24px` | Distance above a `SECTION_LABEL` chapter marker |
| `--pw-section-bottom-gap` | `10px` | Distance below a `SECTION_LABEL` to its owned content |
| `--pw-field-gap` | `10px` | Between fields inside one block |
| `--pw-title-gap` | `8px` | Block title down to its content |
| `--pw-line-h` | `22px` | Handwriting line height (ISO 7mm) |
| `--pw-table-gap` | `14px` | Below a table's bottom border |

**Invariant.** Block spacing is owned by the adjacent-sibling selector `.print-block +
.print-block` alone. A block must never declare its own outer `margin-top` / `margin-bottom`: an
inline style beats the selector and silently reintroduces uneven gaps. This is what previously made
inter-block spacing depend on *which type came next* rather than on a rule. Both print components
were audited to hold this invariant; `SECTION_LABEL` wrappers carry `.print-block--section` so the
wider section gap is chosen by CSS, not by the component.

`.print-info-grid` is a row-major CSS grid with `align-items: baseline`, matching the FormBuilder
canvas. Full-width children (subtables) use `.print-field-full` → `grid-column: 1 / -1`, which needs
a real grid parent to take effect.

### 4.3 The `.print-doc` & `.contract-print-canvas` print exclusions

The global print rules for tables and headings in `src/print.css` exclude both form print layouts and Word-fidelity contract layouts:
- `table:not(.contract-print-canvas *)`
- `th:not(.print-doc *):not(.contract-print-canvas *), td:not(.print-doc *):not(.contract-print-canvas *)`
- `th:not(.print-doc *):not(.contract-print-canvas *)`
- `h1..h6:not(.contract-print-canvas *)`

Author `!important` outranks a plain style attribute, so the unscoped version silently overrode every inline `padding`, `border`, `font-size` and background in the form print templates AND painted forced `1px solid #111111` borders over borderless Word layout tables inside `.contract-print-canvas` (like dual-column letterhead blocks). Excluding both `.print-doc` and `.contract-print-canvas` descendants hands geometry and borders back to their dedicated CSS/inline styles. `src/print.css` also defaults global `@page` to `A4 portrait`, while `ProcessReader.tsx` declares `@page { size: A4 landscape; margin: 10mm; }` locally for SOP swimlane diagrams.

Use a `:not()` exclusion, **not** `revert`. `revert` rolls back to a lower cascade origin (user-agent defaults), it does not fall back to component styles. The `th` background rule needs the same exclusion, otherwise designed header tints are still forced to `#f0f0f0`.

---

## 5. Standard Dialogs & Confirmations (Bắt buộc)

Ứng dụng quy chuẩn hóa cách tương tác xác nhận của người dùng thông qua component dùng chung `src/components/common/ConfirmModal.tsx`.

### Quy tắc tạo mới
- **Nghiêm cấm** gọi trực tiếp các hàm `window.confirm()` hoặc `window.alert()` trong mã nguồn giao diện mới. 
- Tất cả các luồng xác nhận hành động (ví dụ: Xoá bản ghi, Huỷ thay đổi, Reset trạng thái) hoặc thông báo hoàn tất/ban hành bắt buộc phải sử dụng `ConfirmModal` component để đảm bảo tính đồng bộ về thẩm mỹ (Glassmorphism backdrop, icon, button layout) và không bị chặn bởi pop-up blockers của trình duyệt.
- `ConfirmModal` hỗ trợ 4 variants (`danger`, `warning`, `info`, `success`) và cờ `hideCancel?: boolean` cho các hộp thoại thông báo 1 nút hành động duy nhất (`confirmText="OK"` hoặc `"Đóng"`).

### Quy tắc chuyển đổi lũy tiến (Progressive Adoption)
- Để giảm thiểu rủi ro hồi quy (regression) và giữ ổn định cho hệ thống, chúng ta **không thực hiện nâng cấp hàng loạt** toàn bộ code cũ.
- Tuy nhiên, mỗi khi cập nhật tính năng, sửa lỗi hoặc refactor một component mà có chứa lệnh `window.confirm()` hoặc `window.alert()` cũ, nhà phát triển/agent **bắt buộc phải convert tiện tay** toàn bộ các lệnh đó sang `ConfirmModal` trong component đó.

---

## 6. Change Log

| Date | Commit | Change |
|---|---|---|
| 2026-12-09 | `CURRENT` | **Global `tel`/`email` Input Parity (`src/index.css`):** Added `input[type="tel"]` and `input[type="email"]` (base & `:focus`) alongside `text`/`number` selectors so phone and email inputs inherit full `width: 100%`, border radius, and focus rings globally. |
| 2026-12-08 | `CURRENT` | **3-Pane Process Studio & Calm Workflow Controls (`src/index.css`, `ProcessEditor`, `ProcessGeneralSidebar`, `ProcessFormsSidebar`):** Added `.process-studio-body`, `.process-studio-sidebar--left/--right` (responsive `<1024px` overlay), `.process-hover-row`/`.process-hover-reveal` (with CSS Level 4 touch-only fallback), `.process-calm-input`, `.process-draft-ring`, `.process-form-title-btn`, and neutral `.process-segmented-tray` classes. |
| 2026-12-08 | `CURRENT` | **Unified Header `[←] [💾↻]` Pattern Across All 5 Builders (`common/AutoSaveButton`, `useAutoSave`, `FormBuilder`, `ReportBuilder`, `ProcessEditor`, `ContractBuilder`, `ContractFiller`):** Standardized `32×32px` `.header-icon-btn` Back + Save/Auto-Save icon cluster top-left (`PA 1`), removing redundant right-side text `Save` / `X` controls and suppressing toast/alert spam during background auto-save. |
| 2026-12-08 | `CURRENT` | **Process Studio UI Harmonization (`ProcessEditor`, `ProcessVersionsPopover`, `router`):** Aligned `ProcessEditor` to the Contract studio grammar (`52px` Header + `.lifecycle-stepper-tray` single-CTA budget + anchored `ProcessVersionsPopover` + `[⋯]` overflow isolation + `36px` Underline Tabs + Single Hero `.paper-card` + neutral draggable Role chips). |
| 2026-12-08 | `CURRENT` | **Process View 3-Pane Studio & `print.css` Landscape Reset (`ProcessReader`, `print.css`):** Extended edge-to-edge 3-pane studio framing to `ProcessReader` and added `.process-reader-*` / `.process-studio-sidebar` / `.process-flowchart-toolbar` visibility and static-overflow overrides under `@media print` and `body.printing-active`. |
| 2026-12-08 | `CURRENT` | **FormFiller 52px Sticky Header & Calm Canvas Parity (`FormFillerHeader`, `FormFiller`, `SubmissionViewer`, `LocationInputFiller`):** Extended `.header-icon-btn` + `.lifecycle-stepper-tray` studio header grammar to `FormFiller` & `SubmissionViewer` (preserving centered single-paper canvas and print flow), paired with `.process-hover-row`/`.process-hover-reveal` row deletes and neutral `GPS` controls. |
| 2026-09-17 | `CURRENT` | **Dashboard Forms Table Hover-to-Reveal Actions & Segmented Clusters:** Added `.dashboard-form-row:hover .dashboard-form-actions-reveal` and `.dashboard-btn-cluster` utility classes in `src/index.css`. Cột Actions ở trạng thái idle hiển thị dấu ba chấm mờ (`⋯`), ẩn toàn bộ cụm nút (zero layout shift); khi hover vào dòng sẽ hiện 3 cụm nút (Vận hành, In ấn, Thiết kế) mượt mà 0.18s cubic-bezier. |
| 2026-09-22 | `CURRENT` | **ConfirmModal Success Variant & Single-Action Alert Mode:** Extended `ConfirmModal` with `variant="success"` (`CheckCircle` icon with emerald/teal circle) and `hideCancel?: boolean` to support streamlined single-button acknowledgment dialogs (`confirmText="OK"`), eliminating legacy browser `alert()` popups in compliance with Rule 3. |
| 2026-10-26 | `CURRENT` | **Subtraction Design Mantra & ASCII Wireframing:** Added §1.1 codifying the 3 Crucial Audit Questions, 4 Minimalist Criteria, Zero UI Garbage Blacklist, and mandatory Before/After ASCII wireframe comparison with UI Element Audit Table in planning artifacts. |
| 2026-11-26 | `CURRENT` | **Compact `.quote-card` & Operational Chrome Discipline:** Tightened `.quote-card` vertical rhythm (`padding: 1rem 1.5rem`, `margin-bottom: 1.25rem`, `1.02rem` quote text) in `src/index.css` and restricted rendering to the `Processes` home view while replacing bordered row buttons and pill tabs with unified `36px` Segmented Tabs and borderless ghost row actions. |
| 2026-11-26 | `CURRENT` | **Editorial Quote Footer & Edge-to-Edge List Standard:** Replaced `.quote-card` top banner CSS with bottom-anchored `.quote-footer` in `src/index.css`, and standardized edge-to-edge `padding: 0` table cards, dot-pill status badges, and clickable table rows across all Dashboard views. |
| 2026-11-27 | `CURRENT` | **Editorial Tree Table, Crisp Spine & Overflow Consolidation (`index.css`, `Dashboard`, `SubmissionManager`, `SystemTrashView`):** Added `.dashboard-form-spine-cell` (`1px #cbd5e1` vertical spine) with zero sibling row borders (`.dashboard-subrow-cell-last`), pruned `.dashboard-row-reveal` CSS and decorative `.accent-teal` top stripes on Dashboard data sheets, left-aligned version strings with a softer trailing `6px` hollow draft ring (`opacity: 0.6`), converted boxed count badges to quiet `· N` inline text, gated touch opacity behind `@media (hover: none) and (any-hover: none)` on `.dashboard-more-trigger`, and kept only `Fill`/`Verify` + `⋯` on child rows (`⋯` only on parents). |
| 2026-11-27 | `CURRENT` | **Sign-In Editorial Split Canvas (`index.css`, `LoginPage`):** Added `.signin-page`, `.signin-shell`, `.signin-brand`, `.signin-principle`, `.signin-card`, `.signin-input`, `.signin-primary-btn`, and `.signin-back-btn` classes (`<= 860px` responsive stack) in `src/index.css`, establishing a single-focal-CTA, 100%-English sign-in flow paired with AB InBev’s 7th principle slogan. |
| 2026-12-06 | `CURRENT` | **Frequency-Proportional `[ + ]` Creation Tiers & Calm Empty States (`index.css`, `DashboardToolbar`, `Dashboard`, `MasterDataHub`, `ContractRecordsTabView`, `ContractsTabView`):** Added `.toolbar-create-btn` (`36px` neutral outline for rare configuration tabs), `.toolbar-create-btn--accent` (tinted teal for high-frequency `Documents` creation), and `.empty-state-action-link` borderless inline triggers eliminating duplicate empty-state CTA buttons. |
| 2026-12-06 | `CURRENT` | **Header `.lifecycle-stepper-tray` & `.header-icon-btn` Cluster (`src/index.css`, `ContractFiller`, `ContractBuilder`):** Added `32px` segmented tray styling + `32×32px` fixed icon buttons (`--danger`, `--primary`, `--active`) locking header utility coordinates across Contract authoring and filling without single-item `⋯` menus. |
| 2026-12-06 | `CURRENT` | **`print.css` Scope & Default Portrait `@page` (`src/print.css`, `ProcessReader`, `ContractDocxExtensions`):** Scoped global table/heading `!important` print overrides out of `.contract-print-canvas *`, moved `A4 landscape` `@page` into `ProcessReader.tsx` so `src/print.css` defaults safely to `A4 portrait`, and kept screen vs paper geometry aligned. |
