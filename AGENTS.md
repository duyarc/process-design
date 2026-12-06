# Project Rules & Customizations

> **Nguồn quy tắc duy nhất (Single Source of Truth) cho mọi AI agent làm việc trên repo này** — Claude Code, Google Antigravity, hoặc bất kỳ agent nào khác. Không tạo bản sao của tệp này.

---

## PHẦN I: BẢN ĐỒ SỞ HỮU & TÀI LIỆU THIẾT KẾ (OWNERSHIP & DOCS)

### 1. Module Ownership Map
Mỗi tệp mã nguồn thuộc về **đúng một** module, và mỗi module có **đúng một** tài liệu thiết kế chính thức:

| Module | Tệp mã nguồn thuộc module | Tài liệu thiết kế |
|---|---|---|
| **Platform Shell** | `src/App.tsx`, `src/components/Dashboard.tsx`, `src/components/LoginPage.tsx`, `src/components/UserManagement.tsx`, `src/context/AuthContext.tsx`, `src/main.tsx` | [`DESIGN_PLATFORM_SHELL.md`](DESIGN_PLATFORM_SHELL.md) |
| **Process Designer** | `src/components/ProcessEditor.tsx`, `src/components/ProcessReader.tsx`, `src/components/BpmnModelerComponent.tsx`, `src/components/BpmnViewerComponent.tsx`, `src/components/BPMNGuide.tsx`, `src/utils/bpmnXmlGenerator.ts`, `src/utils/layout/*`, `src/bpmn-custom.d.ts` | [`DESIGN_PROCESS_DESIGNER.md`](DESIGN_PROCESS_DESIGNER.md) |
| **Form Designer** | `src/components/FormBuilder.tsx`, `src/components/form/table/*`, `src/components/print/PrintBlankForm.tsx` | [`DESIGN_FORM_DESIGNER.md`](DESIGN_FORM_DESIGNER.md) |
| **Form Operations** | `src/components/FormFiller.tsx`, `src/components/SubmissionManager.tsx`, `src/components/print/PrintFilledForm.tsx`, `src/utils/formUtils.ts` | [`DESIGN_FORM_OPERATIONS.md`](DESIGN_FORM_OPERATIONS.md) |
| **Report Builder** | `src/components/ReportBuilder.tsx`, `src/components/FormReport.tsx`, `src/components/print/PrintReport.tsx`, `src/components/print/PrintScoring.tsx`, `src/components/report/*`, `src/utils/report*` | [`DESIGN_REPORT_BUILDER.md`](DESIGN_REPORT_BUILDER.md) |
| **Master Data** | `src/components/master-data/*`, `src/utils/masterDataUtils.ts`, `server/routes/masterData.cjs` | [`DESIGN_MASTER_DATA.md`](DESIGN_MASTER_DATA.md) |
| **Contracts** | `src/components/contracts/*`, `src/utils/contractUtils.ts`, `src/utils/numberingUtils.ts`, `server/routes/contracts.cjs` | [`DESIGN_CONTRACTS.md`](DESIGN_CONTRACTS.md) |
| **Form Translator** | `scripts/formTranslator/*` | [`DESIGN_TRANSLATOR.md`](DESIGN_TRANSLATOR.md) |
| **Backend & Persistence** | `server.cjs`, `api/index.js` | [`DESIGN_BACKEND.md`](DESIGN_BACKEND.md) |
| **Design System** | `src/index.css`, `src/print.css`, `src/App.css` | [`DESIGN_UI_UX.md`](DESIGN_UI_UX.md) |

#### Shared types (`src/types.ts`)
Mỗi interface dùng chung có **đúng một** tài liệu chủ:
- `Process`, `ProcessStep`, `SOPSignOff`, `SOPSignOffs`, `FormField`, `FormDesignerField`, `RadioOption` ➔ [`DESIGN_PROCESS_DESIGNER.md`](DESIGN_PROCESS_DESIGNER.md)
- `FormTemplateISO`, `LayoutBlockISO`, `FormFieldISO`, `FormRevisionEntry`, `MatrixConfigISO`, `TableColumnConfig`, `TableRowConfig`, `SubtableColumn`, `ColumnSummaryRowConfig`, `TitleFormatISO`, `LinkedWorkStepInfo` ➔ [`DESIGN_FORM_DESIGNER.md`](DESIGN_FORM_DESIGNER.md)
- `Submission`, `SubmissionFieldSnapshot` ➔ [`DESIGN_FORM_OPERATIONS.md`](DESIGN_FORM_OPERATIONS.md)
- `ReportTemplateISO`, `ReportBlockConfig`, `ReportBlockType`, `ReportRevisionEntry`, `ReportDataModel`, `FieldEvaluationResult`, `ReportFieldRuleOverride` ➔ [`DESIGN_REPORT_BUILDER.md`](DESIGN_REPORT_BUILDER.md)
- `MasterFieldType`, `MasterFieldDef`, `MasterList`, `MasterRecord` ➔ [`DESIGN_MASTER_DATA.md`](DESIGN_MASTER_DATA.md)
- `ContractTemplate`, `ContractMasterSlot`, `ContractFieldDef`, `ContractAutoFieldDef`, `ContractPageSetup`, `ContractTemplateRevision`, `NumberingRule`, `NumberingResetCycle`, `MergeFieldSource`, `TextTransformMode`, `DateDisplayFormat` ➔ [`DESIGN_CONTRACTS.md`](DESIGN_CONTRACTS.md)
*(Lưu ý: User, Role, Permissions Matrix nằm trong `AuthContext.tsx` và thuộc `DESIGN_PLATFORM_SHELL.md`)*

### 2. Kỷ luật Tài liệu Thiết kế (Documentation Discipline)
- **Đọc trước khi sửa (Read Before Edit):** Trước khi can thiệp vào file mã nguồn, BẮT BUỘC đọc tài liệu thiết kế của module đó trước. Chỉ đọc symbol liên quan, không đọc cả file. Nếu tài liệu mâu thuẫn mã nguồn: mã nguồn là đúng, cập nhật tài liệu ngay.
- **Cập nhật sau khi sửa (Update After Edit):** Bắt buộc cập nhật tài liệu thiết kế ngay trong cùng lượt sửa (sẵn sàng gộp chung vào 1 commit khi Người dùng ra lệnh push):
  1. *Cập nhật nội dung:* Data model, interface contracts, flow, technical debt bị ảnh hưởng.
  2. *Header Block `Verified At Commit`:* Ghi rõ ngày và tên các mục đã kiểm chứng thực tế:
     `| **Verified At Commit** | (2026-09-18) — FormBuilderProps linkedWorkSteps & UI hint verified against source |`
  3. *Change Log:* Chỉ ghi thay đổi kiến trúc/schema/invariant (tối đa ~15 dòng, xóa dòng cũ khi vượt, không ghi SHA commit, không ghi UI cosmetic).
- **Cấm ghi số dòng (No Line Numbers):** Tuyệt đối không ghi số dòng (`line 45-60`) vào tài liệu vì sẽ lệch khi commit. Luôn tham chiếu bằng tên symbol (`interface FormBuilderProps`, `function extractLinkedWorkSteps`).

---

## PHẦN II: TIÊU CHUẨN GIAO DIỆN & KIẾN TRÚC MÃ NGUỒN (UI/UX & CODE QUALITY)

### 3. Tuân thủ Master Design (UI/UX Compliance)
- **Triết lý Thiết kế Tối giản (Subtraction Design Mantra):** "Mọi phần tử xuất hiện trên màn hình bắt buộc phải có một mục đích cụ thể và thiết yếu. Nếu có thể lược bỏ hoặc gộp lại mà không làm mất tính năng, hãy lược bỏ." Mọi phần tử không trực tiếp phục vụ một quyết định hoặc hành động cụ thể của người dùng đều bị coi là nhiễu thị giác cần phải cắt tỉa.
- **4 Tiêu chuẩn Thiết kế Tối giản (Minimalist Criteria):**
  1. *Loại bỏ triệt để yếu tố trang trí thừa:* Không dùng hiệu ứng gradient màu mè, đổ bóng rườm rà, icon vô nghĩa không mang giá trị điều hướng, không lặp lại huy hiệu (badges) không cần thiết.
  2. *Tỷ lệ Tín hiệu trên Nhiễu cao (High Signal-to-Noise Ratio):* Ưu tiên khoảng trắng (whitespace) thoáng đãng để dẫn dắt tầm mắt; phân cấp thị giác bằng kích thước và độ đậm của kiểu chữ (typography hierarchy) và độ tương phản tự nhiên, không dùng màu sắc lòe loẹt.
  3. *Gộp và Tối giản hóa:* Tận dụng placeholder, inline feedback, và trạng thái tương tác tự nhiên thay vì tạo thêm các khối giao diện phụ trợ hay văn bản giải thích dài dòng.
  4. *Quy tắc Cấm rác UI (Zero UI Garbage Blacklist):* Tuyệt đối cấm các câu chữ hướng dẫn thao tác thừa thãi ("Bấm vào đây để...", "Nhấp..."), tooltip hành vi rườm rà (`title="Nhấp để..."`), và icon chỉ báo tự chế vô nghĩa.
- **Nhãn Hành động Động từ Đơn (Zero Noun-Echo & Chuẩn Thuật ngữ):** Trong ngữ cảnh dòng/tab đã rõ đối tượng, nút bấm, menu `⋯` và tooltip BẮT BUỘC chỉ dùng **Động từ đơn chuẩn hóa** (`Fill`, `Edit`, `Print`, `Duplicate`, `Delete` — tuyệt đối CẤM lặp danh từ như `Print SOP`, `Print Process`, `Edit Form`, `Move to Trash`) và CẤM dùng từ lóng ngoài hệ thống (như `SOP` thay cho `Process`). Để trống nhãn chữ cột hành động trên `<thead>`.
- **Quy trình Phản biện Gọt giũa 5 Cửa Ải (`ui-critique` Skill):** Mọi đề xuất wireframe, gộp/tách màn hình hoặc thiết kế bảng/thanh công cụ BẮT BUỘC kích hoạt và chạy qua đủ 5 cửa ải của global skill `ui-critique` để khử Thiên kiến Cộng thêm (Additive Bias) và bảo toàn ngân sách tối đa 2 điểm nhấn thị giác.
- **CSS Tokens & Utility Classes:** Bắt buộc dùng CSS variables (`var(--primary)`, `var(--neutral-bg)`, …) và utility class (`.paper-card`, `.btn`) trong `src/index.css`. CẤM hardcode inline mã màu (ví dụ `#10a3a3`).
- **Nghiêm cấm `window.confirm()` / `alert()`:** Mọi xác nhận BẮT BUỘC dùng component dùng chung `ConfirmModal` (`src/components/common/ConfirmModal.tsx`).
- **Chuyển đổi lũy tiến (Progressive Adoption):** Khi sửa một component có `window.confirm()` cũ, bắt buộc chuyển toàn bộ sang `ConfirmModal`.
- **Lan truyền đồng bộ (Propagation):** Đổi cấu trúc HTML/class chuẩn phải cập nhật đồng bộ các component tương tự. Thêm CSS token mới phải ghi nhận vào `DESIGN_UI_UX.md`.

### 4. Tiêu chuẩn Kiến trúc & Chất lượng Mã nguồn (Architecture Invariants)
- **4.1 Tách biệt Logic Thuần túy (Pure Utility Extraction — Rule 13.8):** Mọi logic tính toán, mảng (sort, filter, reorder), format, hoặc chuẩn hóa schema KHÔNG phụ thuộc React state/JSX BẮT BUỘC phải tách thành pure function trong module utility (`src/utils/formUtils.ts`, `src/utils/bpmnXmlGenerator.ts`), có types đầy đủ. Component monolith chỉ đảm nhận hiển thị và event delegation.
- **4.2 Triệt tiêu Mã chết (Dead-Code Pruning — Rule 13.7):** Khi nâng cấp hoặc thay thế tính năng, BẮT BUỘC rà soát toàn bộ call-sites và xóa sạch hàm cũ, state cũ, props, hoặc biến không dùng (`TS6133`) trong cùng 1 commit. Cấm để lại orphaned code.
- **4.3 Kiểm soát Phình to Monolith (Monolith Guard — Rule 13.9):** Với các file monolith lớn (>3.000 dòng, đặc biệt `FormBuilder.tsx`), khi thêm phân hệ khép kín mới (modal lớn, inspector panel độc lập) có khối lượng dự kiến >150 dòng JSX, BẮT BUỘC tách sub-component riêng (`src/components/form/`). Không tự ý refactor diện rộng ngoài phạm vi task để đảm bảo zero regression.
- **4.4 Triệt tiêu Biến Destructure (Destructuring Prune — Rule 13.10):** Khi xóa một thuộc tính hoặc biến không còn sử dụng, BẮT BUỘC xóa ngay tên biến đó tại vị trí destructuring (`const { varA, varB } = ...`) và tại hàm trả về (`return { varA }`) trong cùng 1 lần patch để tránh kích hoạt lỗi `TS6133: declared but its value is never read` (do cờ `noUnusedLocals: true`) làm đứt gãy `npm run build`.

### 5. Quy tắc An toàn khi Sửa mã (Safe Patching Invariants)
- **5.1 Đọc trước khi viết replacement (Rule 12.1):** Luôn `view_file` đúng vùng cần sửa và copy chính xác whitespace/indentation. CẤM viết `TargetContent` từ trí nhớ.
- **5.2 An toàn Chuỗi & Cấm Index Slicing (Rule 12.2):** Khi dùng script Node.js/Python để patch file, BẮT BUỘC dùng `content.replace(exact_target, replacement, 1)` với xử lý chuẩn hóa dòng CRLF (`.replace(/\r?\n/g, '\r\n')`). TUYỆT ĐỐI CẤM dùng `lines.slice(start, end)` hoặc line-number index slicing trên Windows vì nguy cơ lệch dòng do CRLF/comment làm cắt cụt code xung quanh gây hỏng cú pháp.
- **5.3 Giới hạn Chunk Patch < 50 dòng (Rule 12.6):** Trên file monolith lớn (>2.000 dòng), mỗi lần thay thế KHÔNG ĐƯỢC VƯỢT QUÁ 50 dòng code, luôn bao gồm tối thiểu 3 dòng context độc nhất trước và sau.
- **5.4 Kiểm tra TypeScript tức thì sau mỗi file (Rule 12.3):** Sau khi sửa xong mỗi file `.ts`/`.tsx`, BẮT BUỘC chạy ngay `npx tsc -p tsconfig.app.json --noEmit` (do `tsconfig.json` gốc dùng project references). Lỗi phát sinh phải sửa dứt điểm ngay tại file đó trước khi sang file tiếp theo.
- **5.5 Không chạy Python inline chứa JSX (Rule 12.4):** Khi script chứa `()`, `=>`, `{}`, `<>`, cấm chạy `python -c "..."` trên PowerShell. Bắt buộc lưu ra file `.py` tạm rồi thực thi.

---

## PHẦN III: QUY TRÌNH 2 GIAI ĐOẠN & GUARDED SINGLE PUSH (WORKFLOW)

### 6. Quy trình Phân luồng Thực thi Tinh gọn (Lean Execution Protocol)

```mermaid
flowchart TD
    Task["Yêu cầu công việc mới"] --> Check{"Phân loại phạm vi & ngữ cảnh?"}
    Check -->|Micro-task hoặc Đã chốt PA trong chat| Fast["Luồng Tinh gọn (Fast-Track)"]
    Check -->|Macro-task / Kiến trúc / Đa module| Standard["Luồng Chuẩn (Standard Track)"]
    
    Fast -->|Thực thi thẳng| Exec["Thực thi Mã nguồn & npx tsc"]
    Standard --> Plan["Giai đoạn 1: Kế hoạch Kiến trúc Sơ bộ"]
    Plan -->|User bấm Proceed| DirectExec["Thực thi Trực tiếp (Bỏ Double Drafting)"]
    DirectExec --> Exec
    
    Exec --> Build["npm run build (1 lần duy nhất)"]
    Build --> LocalCheck["Cập nhật Docs & Nghiệm thu Local (Dừng — KHÔNG tự push)"]
    LocalCheck -.->|Chỉ khi User ra lệnh trực tiếp| Commit["Guarded Single Push (Pre-flight + Logical Commits)"]
```

#### 6.1 Luồng Tinh gọn (Fast-Track — Thực thi tức thì)
- **Điều kiện kích hoạt:** 
  1. *Micro-task:* Tinh chỉnh UI vi mô, sửa lỗi nhỏ, refactor cục bộ (< 50 dòng code, 1–2 file).
  2. *Đã chốt phương án:* Khi Người dùng đã chọn và chốt rõ phương án cụ thể ngay trong chat (ví dụ: Agent phản biện đưa ra PA1, PA2; Người dùng nhắn *"fix theo phương án 1"* hoặc chỉ định rõ *"đổi nút X sang Y"*).
- **Hành vi thực thi (Zero Overhead):**
  - **TUYỆT ĐỐI KHÔNG tạo artifact `implementation_plan.md`** để tránh ép Người dùng bấm Proceed lần 2 thừa thãi (Double Confirmation).
  - Agent đọc `SESSION_LOG.md` để phòng ngừa bẫy cũ, tiến hành sửa mã nguồn trực tiếp, chạy `npx tsc -p tsconfig.app.json --noEmit` sau mỗi file, chạy `npm run build` ở bước cuối cùng, cập nhật tài liệu thiết kế và dừng lại hướng dẫn **Nghiệm thu Local** (Mục 8.1). **TUYỆT ĐỐI KHÔNG tự động commit/push code lên Git.**

#### 6.2 Luồng Chuẩn (Standard Track — Kế hoạch & Thực thi Trực tiếp)
- **Điều kiện kích hoạt:** Thay đổi schema Database, tái cấu trúc đa module (≥ 3 file), thêm sub-system lớn (> 150 dòng JSX), hoặc tính năng mới cần lấy ý kiến The Thinker về định hướng kiến trúc.
- **Bước 1: Kế hoạch Kiến trúc Sơ bộ (Trước khi nhận `Proceed`):**
  - Trình bày tóm tắt: Root cause, Danh sách file ảnh hưởng (`[MODIFY]`, `[NEW]`, `[DELETE]`), Hướng tiếp cận logic.
  - **Cổng Wireframe & Phản biện trước khi trình Plan (Pre-Approval UI Critique Gate):** Với mọi tính năng/sprint có UI, BẮT BUỘC vẽ đầy đủ ASCII Wireframe cho mọi màn hình và trạng thái (Toolbar/Navigation, Empty State, Active State, Drawer/Modal), chạy phản biện qua skill `ui-critique` trên toàn bộ wireframe đó trước rồi mới trình bản đã gọt sạch (kèm Bảng Thẩm định Cắt tỉa) trong Plan để Người dùng phê duyệt.
  - **RÀNG BUỘC CỨNG (NEVER):** TUYỆT ĐỐI CẤM viết các đoạn code thay thế dài dòng ở giai đoạn này.
  - Đặt `RequestFeedback: true` và dừng lại chờ Người dùng duyệt `Proceed`.
- **Bước 2: Thực thi Trực tiếp & Nghiệm thu Local (Sau khi nhận `Proceed`):**
  - **BÃI BỎ HOÀN TOÀN việc viết lại exact code blocks vào markdown (Triệt tiêu Double Drafting):** Người dùng không đọc lại code trong markdown sau khi đã duyệt Proceed. Agent TUYỆT ĐỐI KHÔNG mất thời gian stream code lặp lại vào `implementation_plan.md`.
  - Agent đọc `SESSION_LOG.md`, đọc mã nguồn thực tế và **sửa thẳng vào file code** theo đúng nguyên tắc Chunk < 50 dòng.
  - Chạy `npx tsc -p tsconfig.app.json --noEmit` sau mỗi file; chạy `npm run build` ở bước cuối xác nhận Vite bundle pass 100%.
  - Cập nhật tài liệu thiết kế module tương ứng (`DESIGN_*.md`) và `SESSION_LOG.md` (nếu có bẫy mới).
  - **KHÔNG tự động push lên Git:** Dừng lại sau khi build pass và thông báo **Nghiệm thu Local** theo Mục 8.1. Chỉ commit & push theo Mục 7 khi Người dùng ra lệnh trực tiếp (tại session quản lý server).

### 7. Quy trình Native Git Push Chuẩn (Guarded Single Push)
- **Cổng kiểm soát Push thủ công (No Auto-Push Gate — Bắt buộc):** **TUYỆT ĐỐI CẤM** tự động chạy `git push` (hoặc tự động commit & push) sau khi sửa code hay chạy `npm run build`. Quy trình này **CHỈ được thực thi khi Người dùng ra lệnh push trực tiếp** (tập trung tại session quản lý server).
- **Bước 1 — Smart Pre-flight Audit (Gộp Turn 1 — 1 lệnh duy nhất):**
  1. Gộp kiểm tra `git branch --show-current`, `git status --short`, kiểm tra điều kiện build và trích ngắn diff `DESIGN_*.md` (nếu cần viết commit message) vào **1 lệnh duy nhất**; không gọi `update_steps` thừa cho tác vụ push ngắn.
  2. Đảm bảo nhánh hiện tại là `main` và không lọt file tạm (`.py`, `.tmp`, `.bak`), file bí mật (`.env`), dữ liệu runtime (`data/contract-docx/`, `data/*.json`), hay file nhị phân lớn (> 1 MB ngoài assets chuẩn).
  3. **Smart Build Gate:**
     - Nếu thay đổi chỉ gồm tài liệu/quy tắc non-build (`*.md`, `.gitignore`, `.gitattributes`) ➔ bỏ qua `npm run build`.
     - Nếu có thay đổi mã nguồn/cấu hình build (`src/`, `api/`, `server/`, `vite.config.*`, `tsconfig*`, `package*.json`, `index.html`, `public/`): bỏ qua `npm run build` trùng **chỉ khi** không có file code bị xóa (`D`), `dist/index.html` tồn tại và `LastWriteTimeUtc` của `dist/index.html` **mới hơn** mọi file code đang thay đổi. Ngược lại (hoặc khi gộp nhiều phiên chưa build chung) ➔ chạy `npm run build` 1 lần để đảm bảo Vercel build xanh 100%.
- **Bước 2 — Logical Commit(s) & Conventional Commits (Single Push):**
  - **Nguyên tắc Single Push:** Toàn bộ thay đổi được đẩy lên bằng **ĐÚNG 1 LẦN `git push` duy nhất** (Vercel chỉ kích hoạt 1 lần deploy cho mỗi lần `git push`).
  - *Task đơn lẻ:* Gộp Code + `DESIGN_*.md` + `SESSION_LOG.md` vào **1 commit duy nhất**.
  - *Gom nhiều module/sprint độc lập:* Cho phép tách thành 2–4 commit sạch theo từng phân hệ (mỗi commit kèm `DESIGN_*.md` tương ứng để dễ `git revert` độc lập), rồi push chung trong **1 lần `git push` duy nhất**.
  - *Nhịp push khuyến nghị:* Nên hoàn tất nghiệm thu và push gọn theo từng milestone/ngày (tránh dồn 50+ file qua nhiều sprint mới push để không tốn công chia path thủ công và giảm rủi ro lệch ngữ cảnh).
  - Stage rõ phạm vi (`git add <paths>`); chỉ dùng `git add -A` sau khi Bước 1 xác nhận `git status --short` sạch 100%.
  - **Tiêu chuẩn Commit Message (Conventional Commits):** `<type>(<scope>): <summary>` (`feat`, `fix`, `perf`, `refactor`, `docs`, `chore`; scopes: `contracts`, `master-data`, `router`, `form-designer`, `form-filler`, `dashboard`, `backend`, ...).
- **Bước 3 — Guarded Optimistic Single Push (Gộp Turn 2 — 1 lệnh duy nhất, kiểm `$LASTEXITCODE` ở mọi bước):**
  - **Cấu hình Windows Git ổn định:** Repo đã tắt `core.fsmonitor=false` và `core.untrackedCache=false` trong `.git/config`, đồng thời dùng [`.gitattributes`](.gitattributes) (`* text=auto eol=lf`) để chuẩn hóa xuống dòng LF — **KHÔNG dùng `Stop-Process -Name git -Force`** (vì giết daemon sẽ gây treo `git status` và làm sai `untrackedCache`). Chỉ xóa `.git\index.lock` nếu có lock mồ côi khi không có tiến trình git nào đang chạy; định kỳ chạy `git gc` nếu loose objects vượt quá 2000.
  - Gộp `git add` ➔ `git commit` ➔ Optimistic Push (`git push origin main`, chỉ chạy `git pull --rebase origin main` + push lại khi `$LASTEXITCODE -ne 0`) ➔ `git log -n 3 --oneline` trong **1 lệnh PowerShell duy nhất** (`WaitMsBeforeAsync: 10000`, `NotificationTimeoutSeconds: 30`):
    ```powershell
    git add <paths>; if ($LASTEXITCODE -eq 0) { git commit -m "<type>(<scope>): <summary>"; if ($LASTEXITCODE -eq 0) { git push origin main; if ($LASTEXITCODE -ne 0) { git pull --rebase origin main; if ($LASTEXITCODE -eq 0) { git push origin main } }; if ($LASTEXITCODE -eq 0) { git log -n 3 --oneline } } }
    ```
  - Hoàn tất ➔ báo **Nghiệm thu Online** theo Mục 8.2.

### 8. Quy Chuẩn Chỉ Dẫn Nghiệm Thu Cuối Phiên (End-of-Session Verification Protocol)
Vào cuối mỗi phản hồi/kết thúc phiên làm việc, Agent **BẮT BUỘC** thông báo rõ ràng cho Người dùng nên kiểm tra kết quả tại đâu (**Local** hay **Online**):

#### 8.1 Trường hợp Kiểm tra trên Local (Check Local)
- **Áp dụng khi (Mặc định sau mọi phiên sửa code & build):** Đang trong quá trình phát triển/tinh chỉnh, vừa sửa code & build xong chưa push (theo quy tắc No Auto-Push), hoặc tính năng cần người dùng tương tác thử nghiệm trực tiếp trên máy trước khi ra lệnh push.
- **Tự động kiểm tra Local Server:**
  Agent chủ động chạy lệnh kiểm tra cổng dev server trong hệ thống (Vite port `3000`, Express API port `3001`):
  ```powershell
  Get-NetTCPConnection -LocalPort 3000, 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object LocalPort, State
  ```
- **Quy chuẩn hiển thị Link (Bắt buộc dùng IP thay cho `localhost`):**
  Tuyệt đối không dùng chuỗi `localhost`. Bắt buộc hiển thị theo địa chỉ IP IPv4 (`http://127.0.0.1:3000` hoặc IP mạng nội bộ như `http://192.168.1.119:3000` nếu cần test từ thiết bị khác) để tránh lỗi phân giải IPv6 (`::1`) trên Windows.
- **Hành động phản hồi:**
  - *Nếu Server đang chạy:* Cung cấp ngay đường link trực tiếp (Clickable Markdown Link) theo định dạng IP (ví dụ: `http://127.0.0.1:3000`, `http://127.0.0.1:3000/forms/:id/fill`,...).
  - *Nếu Server chưa chạy:* Báo rõ "Server đang tắt" và cung cấp sẵn lệnh 1 chạm để người dùng khởi động: `npm run dev`, kèm link `http://127.0.0.1:3000`.

#### 8.2 Trường hợp Kiểm tra trên Môi trường Trực tuyến (Check Online)
- **Áp dụng khi:** Người dùng vừa ra lệnh push trực tiếp (tại session quản lý server) và Agent vừa hoàn thành Guarded Single Push lên nhánh `main`, hoặc cần kiểm chứng thực tế trên domain production (Cloudflare R2 presigned URLs, Google OAuth redirect, kiểm thử đa thiết bị).
- **Hành động phản hồi:**
  - Cung cấp liên kết commit mới nhất: [GitHub Commits](https://github.com/duyarc/process-design/commits/main).
  - Cung cấp liên kết trực tiếp tới phiên bản online trên Vercel: [Process Design](https://process.wolver.vn/).
  - Định dạng thông báo mẫu chuẩn tối giản:
    ```markdown
    ### Nghiệm thu Online
    - Commit: [<hash> — <summary>](https://github.com/duyarc/process-design/commits/main)
    - Trải nghiệm trực tiếp: [Process Design](https://process.wolver.vn/) *(chờ Vercel build ~1–2 phút)*
    ```

---

## PHẦN IV: VÒNG LẶP HỌC HỎI & BỘ NHỚ PHIÊN (CONTINUOUS IMPROVEMENT)

### 9. Vòng lặp Tự học Tối giản (Lean Episodic Memory)
Bộ nhớ phiên duy nhất là [`SESSION_LOG.md`](SESSION_LOG.md) tại repo root, tuân thủ triệt để nguyên tắc Subtraction. File này **CHỈ đóng vai trò lưu trữ danh sách Bài học Tích lũy (Negative Constraints)**, bãi bỏ hoàn toàn các bảng thống kê KPI và nhật ký phiên thủ công:
- **Lưu vết lịch sử công việc:** Do `git log` đảm nhận tự động 100% qua Conventional Commits.
- **Lưu vết kiến trúc & hợp đồng dữ liệu:** Do `DESIGN_*.md` (mục Change Log) đảm nhận.
- **Trước khi làm (Giai đoạn 2):** Bắt buộc đọc `## Bài học Tích lũy` trong `SESSION_LOG.md` để nhận diện cạm bẫy kỹ thuật đã từng gặp và phòng ngừa tái diễn.
- **Sau khi hoàn tất task / Trước khi kết thúc phiên (Giai đoạn 3):**
  1. *Phân tích & ghi nhận bẫy mới (nếu có):* Nếu phiên làm việc gặp lỗi hoặc bẫy kỹ thuật mới, phân loại theo nhóm (`LOGIC`, `SCOPE`, `UI`, `BLOAT`, `ENV`) và thêm ngay giải pháp vào bảng `## Bài học Tích lũy` (duy trì tối đa ~20-25 bài học thực chiến nhất). Nếu phiên suôn sẻ không có lỗi mới, KHÔNG chỉnh sửa file này.
  2. *Quy tắc tiến hóa (Rule Evolution):* Khi cùng 1 cạm bẫy lặp lại **≥ 2 lần**, BẮT BUỘC luật hóa thành quy tắc cố định trong `AGENTS.md` và loại bỏ khỏi bảng bài học để tránh trùng lặp.

### 10. Master Index (`README.md`)
Agent PHẢI cập nhật [`README.md`](README.md) nếu: thêm module chức năng mới, thay đổi Tech Stack lõi, hoặc thay đổi quy trình khởi chạy hệ thống.
