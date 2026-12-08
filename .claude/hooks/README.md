# 原始資料保護 hook 說明

在這個專案裡，Claude 只要嘗試修改或刪除原始資料，就會被直接擋下，並顯示：

> ⛔ 原始資料只能由 Jiaren 親自修改

## 檔案

- `.claude/settings.json`：註冊 hook（每次 Claude 使用工具前都會先檢查）
- `.claude/hooks/protect_data.py`：檢查規則本身

## 會被擋下的動作

| 資料 | 被擋下的動作 |
|---|---|
| 網站（本 repo 所有檔案，含 index.html 與 hook 設定本身） | 編輯、覆寫、刪除、搬移、`sed -i`、`>` 覆寫等 |
| 統計試算表 `1aaJKmwlNQABPJvvRSLrAZ9RfQTtPqpX9NjimO4pcCs8` | 寫入、清除、插入列欄、修改試算表設定 |
| 網站 API（Apps Script 端點） | 任何呼叫（curl、WebFetch、瀏覽器工具），避免寫入統計資料 |
| GitHub | git commit / push / reset / checkout / 建立分支等；`gh` 寫入；GitHub MCP 寫入工具 |
| Google Drive | 丟到垃圾桶、改名、搬移、改權限、分享 |

## 仍然可以做的事

- 所有讀取動作：讀網站檔案、讀試算表、讀 Drive、`git status/log/diff/fetch`、查 GitHub
- 在 Drive 建立**新**檔案或複製檔案（例如新的備份、測試報告）
- 把工作表複製到**別的**試算表（備份用）
- 在 repo 以外的位置寫檔（例如 /tmp、專案共用資料夾）

## 限制（請務必了解）

1. **只對 Claude 有效**：只有在 Claude Code 讀到這個 repo 的設定時才會啟動。Jiaren 本人在 GitHub 網頁、Google 試算表、Drive 直接操作完全不受影響；其他程式或人也不受影響。
2. **不是資安防護**：它是防止 Claude 誤改的「護欄」。透過 Python 或其他腳本間接寫檔等少見方式，未必都能偵測到。
3. **Drive 的保護範圍較寬**：hook 無法得知某個 Drive 檔案屬於哪個資料夾，所以在本專案中，所有 Drive 的刪除/修改/分享都會被擋下（建立新檔不受影響）。
4. **Claude 之後也無法幫忙改網站或開 PR**：因為 git commit/push 都被擋。若日後要讓 Claude 協助修改，Jiaren 可以自己暫時移除 `.claude/settings.json` 中的 hook 設定，改完再加回來。
5. 執行環境需要 `python3`（Claude Code 雲端環境已內建）。若找不到 python3，hook 會失效但不會擋住任何動作。
