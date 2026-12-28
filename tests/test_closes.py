"""No network or production writes. Price fields deliberately disagree."""
import datetime as dt
import json
import unittest
import pandas as pd
from scripts import contract_closes as cc, update_data as daily


class Feed:
    def futures_main_sina(self, symbol):
        return pd.DataFrame([{"日期": "2026-12-28", "收盘价": 9, "动态结算价": 19}])

    def futures_zh_daily_sina(self, symbol):
        prices = {"J": 2000, "JM": 1300, "RB": 3000, "I": 600}
        price = prices[symbol[:-4]] + int(symbol[-2:])
        return pd.DataFrame([dict(date=d, close=price, settle=3, hold=45, volume=123) for d in
                             ["2026-12-25", "2026-12-28", "2026-12-29"]])


def sample(feed):
    data = json.loads(daily.DATA_PATH.read_text())
    data["meta"]["cutoffs"]["market"] = "2026-12-25"
    for c in data["contracts"]:
        c["updatedAt"] = "2026-12-25"
    return daily.update_dataset(data, feed, dt.datetime(2026, 12, 29, 10, tzinfo=cc.CST))


class TestCloses(unittest.TestCase):
    def test_prices(self):
        d = sample(Feed())
        daily.validate_schema(d)
        for pair in d["ratios"]:
            a,b = pair["key"].split("/")
            for mm in cc.MONTHS:
                m = pair["m"+mm]
                self.assertEqual(m["updatedAt"], "2026-12-28")
                self.assertEqual(m["contractYm"], "27"+mm)
                px = {k: Feed().futures_zh_daily_sina(k+"27"+mm).iloc[0]["close"] for k in [a,b]}
                self.assertEqual(m["closes"], px)
                self.assertEqual(m["latest"], px[a]/px[b])
        self.assertEqual(d["cycle159"]["currentRatio"], 2009/1309)
        self.assertEqual(d["research"]["snapshot2705"]["live"]["ratios"]["RB/I"],3005/605)
        self.assertEqual(d["contracts"][0]["price"],9)
        d["ratios"][0]["m01"]["latest"] = 1
        with self.assertRaises(ValueError):
            daily.validate_schema(d)

    def test_missing(self):
        class Partial(Feed):
            def futures_zh_daily_sina(self, symbol):
                frame = super().futures_zh_daily_sina(symbol)
                if symbol == "J2701":
                    frame.loc[1,"close"] = float("nan")
                return frame
        d = sample(Partial())
        daily.validate_schema(d)
        for r in d["ratios"]:
            if "J" in r["key"].split("/"):
                self.assertIsNone(r["m01"]["latest"])
        with self.assertRaises(ValueError):
            cc.bars(pd.DataFrame([{"date":"2026-12-28","settle":50}]), "2026-12-28")

    def test_no_contracts(self):
        class Empty(Feed):
            def futures_zh_daily_sina(self, symbol):
                return pd.DataFrame()
        with self.assertRaises(RuntimeError):
            sample(Empty())
