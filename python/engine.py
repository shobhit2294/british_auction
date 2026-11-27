"""Deterministic auction decisions. JSON stdin/stdout, standard library only."""
import json
import sys
from datetime import datetime, timedelta, timezone


def dt(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(timezone.utc)


def iso(value):
    return value.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def decide(data):
    """Compare pre/post supplier rankings and decide whether to extend a close time.

    Ties are ordered by first recorded bid then supplier key. First entry is a rank
    change and an L1 change; improving an unchanged L1 is NOT an L1 change.
    """
    before = data['before']
    after = data['after']
    previous = [x['supplier_key'] for x in before]
    current = [x['supplier_key'] for x in after]
    rank_change = previous != current
    l1_change = (previous[0] if previous else None) != (current[0] if current else None)
    trigger = data['trigger_type']
    if trigger not in ('ANY_BID', 'ANY_RANK_CHANGE', 'L1_CHANGE'):
        raise ValueError('Unknown extension trigger')
    qualifies = {'ANY_BID': True, 'ANY_RANK_CHANGE': rank_change, 'L1_CHANGE': l1_change}[trigger]
    now = dt(data['now'])
    close = dt(data['current_close_at'])
    force = dt(data['forced_close_at'])
    window = timedelta(minutes=int(data['trigger_window_minutes']))
    extension = timedelta(minutes=int(data['extension_minutes']))
    new_close = min(close + extension, force) if qualifies and close - window <= now < close else close
    return {
        'rank_changed': rank_change,
        'l1_changed': l1_change,
        'extended': new_close > close,
        'new_close_at': iso(new_close),
        'reason': {'ANY_BID': 'Bid received in trigger window',
                   'ANY_RANK_CHANGE': 'Supplier rankings changed',
                   'L1_CHANGE': 'Lowest-priced supplier (L1) changed'}[trigger] if new_close > close else None
    }


if __name__ == '__main__':
    try:
        print(json.dumps(decide(json.load(sys.stdin))))
    except Exception as exc:
        print(json.dumps({'error': str(exc)}))
        sys.exit(1)
