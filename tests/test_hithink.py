import os
import unittest
from unittest.mock import Mock, patch

from scripts import hithink as ht
from tests.test_closes import Feed, sample

DAY = '2026-12-28'
START = ht.midnight_ms(DAY)
ENV = {'HITHINK_MODE': 'verify', 'HITHINK_FINANCE_API_KEY': 'dummy'}


def payload(name='J2701.DCE', price=2001, stamp=START):
    return dict(code=0, data=dict(thscode=name, interval='1d', item=[
        dict(timestamp=stamp, close_price=price, settlement=777, open_price=888)]))


class MissingJ(Feed):
    def futures_zh_daily_sina(self, symbol):
        frame = super().futures_zh_daily_sina(symbol)
        if symbol == 'J2701':
            frame.loc[1, 'close'] = float('nan')
        return frame


class TestHithink(unittest.TestCase):
    def test_shanghai_close_only(self):
        self.assertEqual(ht.midnight_ms('2026-01-09'), 1767888000000)
        def read(p):
            return ht.decode(p, 'J2701.DCE', START)
        self.assertEqual(read(payload()), 2001)
        for px in [0, -1, None, True, 'nan', 'inf', '']:
            self.assertIsNone(read(payload(price=px)))
        for ts in [START-1, START+86400000, START//1000, None]:
            self.assertIsNone(read(payload(stamp=ts)))
        wrong_period = payload()
        wrong_period['data']['interval'] = '1m'
        conflict = payload()
        conflict['data']['item'] += payload(price=2100)['data']['item']
        for p in [dict(code=403), payload('J0.DCE'), payload('J2705.DCE'),
                  payload('J2701.SHF'), wrong_period, conflict]:
            with self.assertRaises(ValueError):
                read(p)

    @patch.dict('sys.modules', requests=Mock())
    def test_requests(self):
        import requests
        r = Mock(status_code=200)
        r.json.return_value = payload()
        requests.get.return_value = r
        self.assertEqual(ht.download(['J2701.DCE'], DAY, 'dummy'), {'J2701.DCE': 2001})
        args = requests.get.call_args
        self.assertEqual(args.args[0], ht.API)
        self.assertFalse(args.kwargs['allow_redirects'])
        self.assertEqual(args.kwargs['headers'], {'X-api-key': 'dummy'})
        self.assertEqual(args.kwargs['params'], dict(thscode='J2701.DCE', time_period='day_1',
                                                      start=START, end=START+86399999))
        r.status_code = 302
        with self.assertRaises(ValueError):
            ht.download(['J2701.DCE'], DAY, 'dummy')

    @patch.dict(os.environ, {}, clear=True)
    @patch('scripts.hithink.download')
    def test_disabled_missing_and_error(self, get):
        self.assertEqual(ht.apply({}, DAY)['status'], 'off')
        os.environ['HITHINK_MODE'] = 'fallback'
        self.assertEqual(ht.apply({}, DAY)['status'], 'missing')
        get.assert_not_called()
        os.environ.update(ENV)
        get.side_effect = Exception('dummy')
        result = ht.apply({}, DAY)
        self.assertEqual(result['status'], 'error')
        self.assertNotIn('dummy', str(result))

    @patch.dict(os.environ, ENV, clear=True)
    @patch('scripts.hithink.download')
    def test_verify_and_opt_in_fill(self, get):
        get.return_value = {'J2701.DCE': 2004, 'RB2705.SHF': 3005}
        def check(feed):
            data = sample(feed)
            return next(p['m01'] for p in data['ratios'] if p['key'] == 'J/JM')
        cell = check(Feed())
        self.assertEqual(len(get.call_args.args[0]), 12)
        self.assertTrue(cell['conflict'])
        self.assertEqual(cell['latest'], 2001/1301)
        self.assertIsNone(check(MissingJ())['latest'])
        os.environ['HITHINK_MODE'] = 'fallback'
        cell = check(MissingJ())
        self.assertEqual(cell['latest'], 2004/1301)
        self.assertEqual(cell['sources'], {'J': ht.LABEL, 'JM': '新浪'})
        self.assertFalse(cell['conflict'])
