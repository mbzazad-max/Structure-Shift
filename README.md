# Structure Shift board

Market structure for 36 Binance coins on **1H, 2H, 4H, 8H, 12H, 1D and 1W** and 12 market gauges on **1H, 4H, 1D and 1W**: trend (Uptrend / Downtrend / Range),
close-based BOS / CHoCH structure, the candle close that flips it, continuation level, pending flag, a status-change log,
and strong support / resistance clusters (fib + FVG + swings + structure + EMA, from 4H, 1D and 1W).

Live (owner login): https://dashboards.mbzazad.workers.dev/structure-shift/

## Fear & Greed board (added 18 Dec 2026 as BTC Valuation; renamed 20 Dec 2026)
`/fear-greed/` on the home site (the old `/btc-valuation/` address redirects there; also `/structure-shift/btc-valuation/`). Its files keep the `btc-valuation` folder name inside this repo and Worker, so builds and tests are unchanged: the same engine on **BTC/coin** pairs for the 35 coins
(how many coins one BTC buys, e.g. BTC/BNB 103). Bullish BTC/coin structure = the coin is getting cheaper against BTC (buy the coin);
bearish = pricier (sell it back to BTC). A score from -100 to +100 weighs each timeframe's structure (1H 0.5 … 1W 2) into
Cheap / Getting cheaper / Neutral / Getting pricier / Expensive.
- Data: no new Market-Data series. `build/valuation.js` divides BTCUSDT by <coin>USDT candle by candle (open and close exact; intrabar
  high/low estimated, config/valuation.json `estimator`; checked against Binance's real ETHBTC: same structure direction 93% on 4H, 99% on 1H).
- Files: `config/valuation.json`, `build/valuation.js`, `tests/valuation.js`, `public/btc-valuation/` (index.html in SHA256SUMS,
  data.json + freshness.json built). The Worker serves `/btc-valuation/ms.js` and `cloud.js` from the root, so the page shares them.
- **SMA and Golden / Death cross tabs** (19 Dec 2026): `reference/sma-status/build.js` is a byte-identical copy of the SMA Status build
  (mbzazad-max/sma-status 62c24c1, in SHA256SUMS). build/valuation.js writes BTC/coin close-only CSVs (1D + 1H, exact ratios) to a scratch
  folder, runs that build on them and saves `public/btc-valuation/sma.json`. When SMA Status's build changes, copy it again and update SHA256SUMS.
  Since 30 Dec 2026 each SMA row says "ETH cheap" (BTC/coin above that average) or "ETH pricey" (below), and the badge counts the averages the coin is cheap on.
- **Alt Fear & Greed tab** (19 Dec 2026, `#altfg`): `build/altfg.js` scores how greedy the 35 alts are **against BTC** (0-100):
  50% Valuation (average board score, all Expensive = 100) + 50% Breadth (% of BTC/coin pairs below their 50D SMA); Speed (7D move) is
  shown but weighted 0 (no edge in the backtest). Daily history since Sep 2019 from a per-bar copy of the engine's structure walk
  (tests/altfg.js checks it against ms.js), shown next to CoinMarketCap and alternative.me Fear & Greed from Market-Data `data/history/`.
  Weights, cut-offs and the backtest summary live in config/valuation.json `altfg`; output `public/btc-valuation/fg.json`.
  Per coin (19 Dec 2026): 60% that pair's valuation + 40% Stretch (coin above its 50D vs BTC, ranked vs its own last 2 years), `altfg.coin`.
- **Our CFGI-style Fear & Greed** (19 Dec 2026, top of the `#altfg` tab, above the CFGI widgets): `build/cfgi.js` scores BTC, ETH, SOL,
  BNB and (same day, `cfgi.all_pairs`) every other board coin with 400+ days of candles, 0-100 on **1D and 1W** (1W once a coin has ~3 years) with cfgi.io's ten signals and published weights (Price 30, Impulse 30, eight others 5 each), each signal
  ranked against the coin's own history (1D 365 days, 1W 208 weeks; no look-ahead). Data from Market-Data only: Binance 1D candles
  (1W = complete Monday weeks), CRYPTOCAP:BTC.D for BTC dominance, coin/BTC for alt dominance, Binance taker-buy share
  (`whale/taker_1d.csv`, BTC and ETH) standing in for the order book. Search, Social and Whale have no free history: empty slots,
  weight shared out over the rest. Forward returns by zone are recomputed every build. Settings `config/valuation.json` `cfgi`;
  output `public/btc-valuation/cfgi.json` (latest readings, loaded when the tab opens) + `cfgi/<SYM>.json` (history and test, loaded when a coin is picked); `tests/cfgi.js` checks no look-ahead and the output.
- **Fear & Greed email** (20 Dec 2026, owner: "email when greed goes to above 70"): `build/fgalert.js` runs after build/cfgi.js and emails
  when BTC's score closes above 70 on **1D or 1W** (closed candles only). One email per run: it re-arms once the score closes at or below 65,
  so a wobble around 70 does not repeat it (BTC since 2018: about 5 daily and 1.5 weekly emails a year). Each email has that signal's past record
  (BTC move 30 / 90 days or 4 / 13 weeks later). The workflow opens a GitHub issue mentioning @mbzazad-max (GitHub emails it), like the structure
  flip alerts. Settings `config/valuation.json` `cfgi.alert`; state `history/fg_alerts.json` (only bars newer than the last check, so rebuilds never repeat);
  `tests/fgalert.js` replays the history bar by bar.
- **Market gauges graphs** (22 Dec 2026, `#gauges`): one graph per gauge, same design as the coin graph on `#altfg` (F&G line in zone colours,
  level on the right axis, dashed RSI(7) with 30 / 70 lines, 1D / 1W, a drop-down for 1Y or one calendar year, Full screen). RSI(7) is worked out in the page from the
  level in `gauges/<ID>.json` and is not inverted, so on USDT.D, USDC.D and USDT.D+USDC.D a high RSI goes with fear.
- **Market now, in words** (22 Dec 2026, below Regime history): `ggNow()` in the page writes the read from `gauges.json` and the gauge histories, so it
  changes with every build. The Risk 25 / 75 test it quotes is `regime.<tf>.bt.level_rows` (all history) and `level_recent` (from 2022) from build/gauges.js.
- **Cheap / expensive reading** (23 Dec 2026, Structure tab, every coin; ETH trial first): `build/value.js` compares the price with the lowest and highest price
  of the last 6 months and 1, 2, 3 and 4 years, in dollars and against BTC. **Cheap** = in the bottom 25% of the 1-year lowest-to-highest range and
  the weekly Fear & Greed in fear; **Expensive** = in the top 25% with greed. Structure is shown beside it as Bullish / Bearish from the coin's side and is
  not part of the label. Against BTC the mood is the same method run on coin/BTC candles (ETH: Binance's own pair; others: coin USDT ÷ BTCUSDT).
  Days before Binance listed GRAM, HYPE, ONDO, RENDER and TAO come from OKX, KuCoin or Gate (frozen files in Market-Data `data/tv`, setting `older`), for the periods only; a period the prices do not cover is left empty.
  A coin too new for a weekly score uses its daily one; under a year of candles = no label. The boxes, filters and sort on the tab use these labels, not the old score. Settings `config/valuation.json` `value`; output `public/btc-valuation/value.json`; past record recomputed on every build; `tests/value.js`.
- **Stocks & Metals** (22 Dec 2026, `#stocks`): `build/stocks.js` gives the S&P 500, gold, silver (Market-Data `tv/`) and 18 shares (repo
  stock-data, newest file wins) the same Fear & Greed as the coins on **1D and 1W**, on the same page code as `#altfg` (`cfUse()` swaps the
  data). Differences: windows in trading days (252 a year), Monday-Friday weeks, Dominance becomes Strength (vs the S&P 500 or gold), and no
  order book, search, social or whale signal (crypto only), so six signals share 100%. SPCX appears once it has 346 daily candles; BMNR starts at
  its 5 Jun 2025 US listing. stock-data does not dispatch: new shares data shows on the next hourly build. Settings `config/valuation.json` `stocks`;
  output `public/btc-valuation/stocks.json` + `stocks/<SYM>.json`; `tests/stocks.js` checks no look-ahead, the weeks and the output.
- **Risk Level** (29 Dec 2026, `#risk`): `build/risk.js` scores BTC from 0 (cheap) to 1 (overheated), in the style of Benjamin Cowen's private risk
  metric with our own formula: the average of price against its growth curve and price against its 350-day average, each placed between a 1% and a 99%
  quantile line that is refitted every month from earlier days only. Market-Data BTCUSDT 1D, plus the frozen `config/btc_early.csv` (Coin Metrics to 2015,
  Coinbase to Aug 2017). The tab shows the score, its history, the price at each level and the past record; the $100-a-week test is a fixed study result.
  Settings `config/valuation.json` `risk`; output `public/btc-valuation/risk.json`; `tests/risk.js` checks no look-ahead, the price levels and the output.
  **Short term** (same day, a switch on the tab, under test and marked not proven): `short()` in build/risk.js, a 0 to 1 score for local bottoms (mean rank in
  the last 365 days of the gap to the 50-day average, RSI(14) and the distance from the 60-day high) with a bull sign (first Low) and a bear sign (Low, then
  a close 10% above the 30-day lowest close). Bull / bear = Dip Buy's vote. Each new sign sends one email (`runRisk()` in build/fgalert.js, about 3 to 4 a year; the first run sends nothing). Signs from 29 Dec 2026 on are counted apart as the real test. Settings `risk.short`.
- **Stablecoin dominance emails** (21 Dec 2026, owner: "alert for usdt.d & (usdt.d+usdc.d) for D/W when they reaches greed & fear zones"):
  the same script, rules in `cfgi.alert.rules`: USDT.D and USDT.D+USDC.D Market gauges scores on **1D and 1W**, one email when the score
  closes above 75 (greed zone, re-arms at 70) and one when it closes below 25 (fear zone, re-arms at 30). The scores are the board's inverted
  ones: greed = stablecoin dominance falling, fear = rising. Runs after build/gauges.js; only bars whose period is over are read.
  Each email shows BTC's move after past signals of the same kind.
- Built in the same workflow run as the board, right after it; skips when its inputs are unchanged. Fake-out tags are not applied (studied on USDT pairs).

## How it runs
- **Data**: the board reads ONLY from Market-Data (`mbzazad-max/market-data`), the shared candle store for every dashboard.
  It never calls Binance or TradingView itself. What Market-Data holds for it:
  - Coins: Binance spot USDT pairs, 1H, 4H, 1D (`binance/<SYM>USDT/<TF>`), fetched by Market-Data's own GitHub workflow
    (binance.yml) every 4 hours, 7 min after each 4H close. 2H is built here from 1H, 8H and 12H from 4H (coins only, added 26 Nov 2026;
    only complete, UTC-aligned candles, like Binance's 2h/8h/12h); 1W is built from 1D.
  - Gauges: TradingView `CRYPTOCAP:*` 1H and 4H, loaded by the daily 11:30 Sydney Claude task (TV_TASK.md); 1D and 1W built
    from 4H. USDT.D+USDC.D is the candle-by-candle sum; USDT.D also has its own row (added 20 Nov 2026). ETHBTC from Binance (1H, 4H).
- **Build**: `.github/workflows/build.yml` runs when Market-Data imports a series the board uses (dispatched by Market-Data),
  on the Refresh button, daily at 01:05 UTC and on pushes. `build/build.js` runs the page's own engine (`public/ms.js`) and writes
  `public/data.json` + `public/freshness.json`. It skips when no input changed and keeps a row's last good version on any failure.
- **Page**: `public/index.html` = the claude.ai artifact page (Structure Shift Board, artifact TYw4191SyBwjXrA2Cg4gb9) with the
  1H column added and the artifact's own data code (claude.ai database, TradingView refresh button) removed, so the page reads
  only the built data.json; `cloud.js` adds Refresh, the freshness strip and the
  "← Dashboards" link. `reference/` keeps the artifact's original page and engine; `reference/SHA256SUMS` locks the files.
- **Fake-out tags** (26 Nov 2026): fresh 4H/1D coin flips get Strong / Weak / Normal (4H), Waiting / Confirmed (+BTC) (1D),
  Failed or Fake-out, from the study in the Trading project (claude/mstruct/fakeout_backtest.md). Engine adds `flipq`; build/build.js sets the tag.
- **Tests**: `node tests/engine.js` (run by the workflow): 1H present, and 4H / 1D / 1W and the zones identical to the original engine.

Config: `config/board.json` (rows, Market-Data series, scale). Removed rows: MNT, VVV, LIT, LEO, XMR (not on Binance).
