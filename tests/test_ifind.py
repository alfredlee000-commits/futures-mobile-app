import os
import unittest
from unittest.mock import Mock,patch
from scripts import ifind

DAY='2026-12-29'

def sample():
    return {ym:{k:{} for k in ifind.cc.CODES} for ym in ('2701','2705','2709')}


def entry(name='J2705.DCE',day=DAY,value=1953.5):
    return dict(thscode=name,time=[day],table=dict(close=[value],settlement=[9999]))


class IFIndTests(unittest.TestCase):
    def test_exact_closes_only(self):
        expected=ifind.symbols(sample())
        self.assertEqual(len(expected),12)
        raw=dict(errorcode=0,tables=[entry('j2705.DCE'),entry('J0.DCE'),entry('J2705.SHF'),
            entry('JM2701.DCE',day='2026-12-28'),entry('I2709.DCE',value=None),
            entry('JM2709.DCE',value=0),entry('RB2705.SHF','20261229',2940)])
        self.assertEqual(ifind.decode(raw,expected,DAY),{'J2705.DCE':1953.5,'RB2705.SHF':2940})
        raw['tables'].append(entry(value=999))
        with self.assertRaises(ValueError):
            ifind.decode(raw,expected,DAY)

    @patch.dict('sys.modules',requests=Mock())
    def test_protocol(self):
        import requests
        post=requests.post
        def mock(data):
            r=Mock(status_code=200)
            r.json.return_value=data
            return r
        post.side_effect=[mock({'data':{'access_token':'dummy'}}),mock({'errorcode':0,'tables':[entry()]})]
        self.assertEqual(ifind.download(ifind.symbols(sample()),DAY,'test'),{'J2705.DCE':1953.5})
        args=post.call_args.kwargs
        self.assertFalse(args['allow_redirects'])
        self.assertEqual(args['json']['indicators'],'close')
        self.assertEqual(args['json']['functionpara']['Fill'],'Omit')
        self.assertEqual(args['json']['startdate'],args['json']['enddate'])

    @patch.dict(os.environ,{},clear=True)
    @patch('scripts.ifind.download')
    def test_opt_in(self,get):
        books=sample()
        self.assertEqual(ifind.apply(books,DAY)['status'],'off')
        os.environ['IFIND_MODE']='verify'
        self.assertEqual(ifind.apply(books,DAY)['status'],'missing')
        get.assert_not_called()
        os.environ['IFIND_REFRESH_TOKEN']='dummy'
        books['2705']['J'][DAY]={'close':1954.0}
        get.return_value={'J2705.DCE':1953.5,'RB2705.SHF':2940}
        result=ifind.apply(books,DAY)
        self.assertEqual(result['conflicts'],['J2705'])
        self.assertNotIn(DAY,books['2705']['RB'])
        os.environ['IFIND_MODE']='fallback'
        self.assertEqual(ifind.apply(books,DAY)['added'],['RB2705'])
        self.assertEqual(books['2705']['J'][DAY]['close'],1954.0)
        self.assertIsNone(books['2705']['RB'][DAY]['volume'])
        get.side_effect=Exception('dummy')
        self.assertNotIn('dummy',str(ifind.apply(books,DAY)))
