import datetime as dt
import unittest
from scripts import contract_closes as cc, fetch_and_backtest_gen3 as g


class TestHistory(unittest.TestCase):
    def test_history(self):
        book = {k:{} for k in cc.CODES}
        for i in range(240):
            d = dt.date(2025,9,1) + dt.timedelta(days=i)
            if d.weekday() < 5:
                for code,p in zip(cc.CODES,[2000+i%7,1200,3000,650]):
                    book[code][str(d)] = dict(close=p,settle=5,volume=200,oi=100)
        rows = g.contract_rows("2605",book)
        self.assertEqual(rows[0]["date"],"2026-01-01")
        self.assertEqual(rows[-1]["date"],"2026-04-24")
        for r in rows:
            for pair in cc.PAIRS:
                a,b = pair.split("/")
                self.assertEqual(r[pair.replace('/','_')],r[a]/r[b])
        q = g.quantiles(rows,"2026-12-28")["m05"]
        self.assertEqual(q["RB/I"]["p50"],3000/650)
        self.assertEqual(g.quantiles(rows,"2026-04-29")["m05"],{})
        self.assertEqual(g.run_rolling_proxy_backtest(rows)["tradingDays"],len(rows))
        with self.assertRaises(ValueError):
            g.contract_events([rows[-1],dict(rows[0],contractYm="2609")])
        self.assertEqual(g.window("2701")[0],dt.date(2026,9,1))
        self.assertEqual(g.window("2609")[0],dt.date(2026,5,1))
