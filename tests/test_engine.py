import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'python'))
from engine import decide

class EngineTest(unittest.TestCase):
    def data(self,trigger='ANY_BID',now='2026-01-01T17:55:00Z',before=None,after=None):
        return dict(trigger_type=trigger,now=now,current_close_at='2026-01-01T18:00:00Z',forced_close_at='2026-01-01T18:08:00Z',trigger_window_minutes=10,extension_minutes=5,before=before or [],after=after or [])
    def test_any_bid(self):self.assertTrue(decide(self.data())['extended'])
    def test_before_window(self):self.assertFalse(decide(self.data(now='2026-01-01T17:49:59Z'))['extended'])
    def test_exact_window_start(self):self.assertTrue(decide(self.data(now='2026-01-01T17:50:00Z'))['extended'])
    def test_at_close(self):self.assertFalse(decide(self.data(now='2026-01-01T18:00:00Z'))['extended'])
    def test_force_cap(self):
        d=self.data();d['extension_minutes']=20
        self.assertEqual(decide(d)['new_close_at'],'2026-01-01T18:08:00.000Z')
    def test_rank_unchanged(self):
        b=[{'supplier_key':'a'},{'supplier_key':'b'}]
        self.assertFalse(decide(self.data('ANY_RANK_CHANGE',before=b,after=b))['extended'])
    def test_rank_changes(self):
        a=[{'supplier_key':'a'},{'supplier_key':'b'}];b=[{'supplier_key':'b'},{'supplier_key':'a'}]
        self.assertTrue(decide(self.data('ANY_RANK_CHANGE',before=a,after=b))['extended'])
    def test_l1_unchanged(self):
        a=[{'supplier_key':'a'},{'supplier_key':'b'}];b=[{'supplier_key':'a'},{'supplier_key':'c'},{'supplier_key':'b'}]
        self.assertFalse(decide(self.data('L1_CHANGE',before=a,after=b))['extended'])
    def test_l1_changed(self):
        a=[{'supplier_key':'a'},{'supplier_key':'b'}];b=[{'supplier_key':'b'},{'supplier_key':'a'}]
        self.assertTrue(decide(self.data('L1_CHANGE',before=a,after=b))['extended'])
    def test_first_bid_l1_change(self):
        self.assertTrue(decide(self.data('L1_CHANGE',after=[{'supplier_key':'a'}]))['extended'])
    def test_force_never_extended_past(self):
        d=self.data();d['current_close_at']=d['forced_close_at'];self.assertFalse(decide(d)['extended'])
if __name__=='__main__':unittest.main()
