# 定期定額回測：0050、VOO、VT、QQQ、QQQM

網頁：<https://kevinrockpig.github.io/dca-backtest/>

0050、VOO、VT、QQQ、QQQM 每月投入 5～20 年的回測，以及組合比較、補齊期、未來情境與 GK 退休提領試算。純靜態網頁（HTML＋JavaScript），不需要建置，設定只存在使用者自己的瀏覽器。

> 回測只代表過去，不保證未來。本頁是一般性的研究參考與試算工具，不構成任何投資建議。

## 檔案

| 檔案 | 內容 |
|---|---|
| `index.html`、`style.css` | 頁面與樣式（淺色／深色） |
| `app.js` | 讀設定、填數字、畫圖（D3） |
| `dca.js` | 計算：本月扣款（美股可換成美元下單）、補齊期、你的組合、未來情境、GK 退休提領 |
| `data/dca.json` | 回測結果（只有算好的結果，不含原始行情） |
| `vendor/d3.min.js` | D3 v7.9.0（ISC 授權，見 `vendor/d3.LICENSE`） |
| `tests/dca.test.mjs` | 計算的測試 |

## 本機預覽與測試

```
python3 -m http.server 8000
```

打開 <http://localhost:8000>（直接點兩下 `index.html` 會因為瀏覽器的安全限制讀不到資料檔）。

```
node --test
```

## 更新回測資料（每年一次）

資料由股票追蹤系統（私人 repo）的研究程式產生，兩個 repo 放在同一個資料夾底下：

```
cd stock-tracker-system/stock-scraper-python
PYTHONPATH=. venv/bin/python -m research.concentration download   # 0050 與匯率（FinMind，已下載的會跳過）
PYTHONPATH=. venv/bin/python -m research.dca download             # 美股 ETF（Yahoo）
PYTHONPATH=. venv/bin/python -m research.dca build                # 寫到 ../../dca-backtest/data/dca.json
```

再到這個 repo 提交 `data/dca.json`。

## 算法摘要

- 每月 6 日（遇假日順延）扣款，依比例分到各檔，不賣出、不再平衡；回測以每月 2.5 萬計算，其他金額等比例換算
- 美股 ETF 以台幣計，股利先扣 30% 美國預扣稅再投入；0050 股利全部再投入
- 上市較晚的用同指數接：QQQM 之前用 QQQ、VOO 之前用 SPY、VT 之前用 VTI 45%＋EFA 45%＋EEM 10%
- 參考組合 50/30/20：0050、VOO、VT、QQQM 每 10% 一格的 286 種組合裡，四個期間排名最穩定的是 50/20/30；把一部分 QQQM 換成 VOO，避免把科技股押得更重。從這麼多組合挑出來，一定有運氣成分
- 未來情境、補齊時間與退休提領用固定報酬的假設（4%／7%／10%），不是預測
- GK 規則依 Guyton 與 Klinger（2006）

資料來源：0050 與匯率來自 FinMind，美股 ETF 來自 Yahoo Finance；這個 repo 只放算好的回測結果，不提供原始行情。

## 版權

© 2026 版權所有，保留一切權利（`vendor/` 內的 D3 依其 ISC 授權）。
