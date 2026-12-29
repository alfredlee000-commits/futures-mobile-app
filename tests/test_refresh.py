import datetime as dt
import json
import unittest
from scripts import contract_closes as cc, update_data as daily


class Refresh(unittest.TestCase):
    def test_retry_decision(self):
        d=json.loads(daily.DATA_PATH.read_text())
        last=dt.date.fromisoformat(d['meta']['cutoffs']['market'])
        night=dt.datetime.combine(last,dt.time(23),cc.CST)
        for item in d['contracts']:
            item.update(status='live',updatedAt=str(last))
        # Use a complete fixture even when the live snapshot is partial.
        for r in d['ratios']:
            a,b=r['key'].split('/')
            for mm in cc.MONTHS:
                r['m'+mm].update(status='live',updatedAt=str(last),latest=1,closes={a:1,b:1})
        d['meta']['dataMode']='live'
        self.assertTrue(daily.current(d,night))
        self.assertTrue(daily.current(d,night+dt.timedelta(hours=8)))
        self.assertFalse(daily.current(d,night+dt.timedelta(days=3)))
        d['ratios'][0]['m01'].update(status='missing',latest=None,closes={})
        self.assertFalse(daily.current(d,night))
