# Macau GP · 澳門東望洋 GT3 — 整合版

> 本分支整合咗三個 fork 嘅改動，歡迎試玩同回報：
> - 🌧️ [tinchak0207/Macau-GP](https://github.com/tinchak0207/Macau-GP) — 環境細節、燈光與雨天路面渲染
> - 🕹️ [HKCJohn/Macau-GP](https://github.com/HKCJohn/Macau-GP) — 操作手感、鏡頭與碰撞回饋
> - 🌐 [Dinis0404/Macau-GP](https://github.com/Dinis0404/Macau-GP) — 線上聯機（房間、準備系統、時鐘同步開賽、車內後視鏡、畫質設定）
> - 🚀 [awa486-nekorin/Macau-GP](https://github.com/awa486-nekorin/Macau-GP) — Driving Foundation V1（240Hz 車輛動力學模組、驗證套件、燈光升級、離線載入）
> 原作：[Kasonkong/Macau-GP](https://github.com/Kasonkong/Macau-GP)

# Macau GP · 澳門東望洋 GT3

**[進入遊戲](https://kasonkong.github.io/Macau-GP/)**　·　[試駕 911 號車的駕駛席](https://kasonkong.github.io/Macau-GP/?car=911&view=driver)

在澳門東望洋街道賽道挑選 8 個品牌、18 輛 GT3 賽車。從起點直路出發，穿過東方彎，重煞入葡京彎，再挑戰山路。車庫可選晴天、黃昏、陰天、細雨、大雨或雨後放晴。

**快賽**是一圈 18 車同場，**正賽**跑 16 圈。想熟習煞車點，可以先選單人**計時**。待紅燈轉綠後起步，入彎前要自行煞車。

## 操作

| 電腦按鍵 | 功能 |
| --- | --- |
| W 或 ↑ | 加速 |
| S 或 ↓ | 煞車，停定後按住倒車 |
| A、D 或 ←、→ | 左右轉向 |
| F ／ C ／ V | 駕駛席切換 ／ 輪換鏡頭 ／ 追拍 |
| B ／ J | 切換天氣 ／ 車內手動掃雨刷 |
| P ／ R | 暫停 ／ 重置車輛並加時 3 秒 |

手機建議橫向遊玩。左邊控制方向，右邊控制油門及煞車。首次載入會下載約 40 MB 遊戲資源。

[<img src="./Macau-GP-QR.png" alt="掃描二維碼進入遊戲" width="164" height="164">](https://kasonkong.github.io/Macau-GP/)

## 關於遊戲

這是非官方模擬賽車遊戲。賽道、車輛和音效經過遊戲化處理，部分車款使用相近車型的錄音。模型及音效來源可在車庫的署名頁查看。

此倉庫提供瀏覽器遊戲的發佈檔案。GitHub Pages 從 `main` 根目錄載入 `index.html` 和 `assets/`。如要在本機試玩，請在倉庫根目錄啟動靜態網頁伺服器，再用瀏覽器開啟。
# Macau GP · 澳門東望洋 GT3

**[進入遊戲](https://kasonkong.github.io/Macau-GP/)**　·　[試駕 911 號車的駕駛席](https://kasonkong.github.io/Macau-GP/?car=911&view=driver)

在澳門東望洋街道賽道挑選 8 個品牌、18 輛 GT3 賽車。從起點直路出發，穿過東方彎，重煞入葡京彎，再挑戰山路。車庫可選晴天、黃昏、陰天、細雨、大雨或雨後放晴。

**快賽**是一圈 18 車同場，**正賽**跑 16 圈。想熟習煞車點，可以先選單人**計時**。待紅燈轉綠後起步，入彎前要自行煞車。

## 操作

| 電腦按鍵 | 功能 |
| --- | --- |
| W 或 ↑ | 加速 |
| S 或 ↓ | 煞車，停定後按住倒車 |
| A、D 或 ←、→ | 左右轉向 |
| F ／ C ／ V | 駕駛席切換 ／ 輪換鏡頭 ／ 追拍 |
| B ／ J | 切換天氣 ／ 車內手動掃雨刷 |
| P ／ R | 暫停 ／ 重置車輛並加時 3 秒 |

手機建議橫向遊玩。左邊控制方向，右邊控制油門及煞車。首次載入會下載約 40 MB 遊戲資源。

[<img src="./Macau-GP-QR.png" alt="掃描二維碼進入遊戲" width="164" height="164">](https://kasonkong.github.io/Macau-GP/)

## 關於遊戲

這是非官方模擬賽車遊戲。賽道、車輛和音效經過遊戲化處理，部分車款使用相近車型的錄音。模型及音效來源可在車庫的署名頁查看。

此倉庫提供瀏覽器遊戲的發佈檔案。GitHub Pages 從 `main` 根目錄載入 `index.html` 和 `assets/`。如要在本機試玩，可直接雙擊 `index.html` 開啟（必須保留 `assets/` 與 `assets/packs/` 資料夾），或在倉庫根目錄啟動靜態網頁伺服器後用瀏覽器開啟。離線包由 `node tools/build-file-packs.mjs` 生成，可用 `node tools/verify-file-protocol.mjs` 驗證。
