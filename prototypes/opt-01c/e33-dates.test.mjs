import test from 'node:test';
import assert from 'node:assert/strict';
import {pragueDay} from '../../shared/sitemap-history.js';
import {localDateTime,pragueEventDate} from '../../shared/event-details/state.js';
import {dateText} from '../../scripts/event-detail-pilot.mjs';

test('E33 calendar dates retain locale, Prague midnight and daylight saving boundaries',()=>{
  const locales={cs:'cs-CZ',en:'en-GB',de:'de-DE',sk:'sk-SK',pl:'pl-PL',hu:'hu-HU'};
  const timestamps=['2026-03-28T23:15:00Z','2026-07-14T22:01:00Z','2026-10-25T01:15:00Z','2026-12-31T23:15:00Z'];
  for(const stamp of timestamps){
    const instant=new Date(stamp);
    for(const [lang,locale] of Object.entries(locales)){
      const expected=new Intl.DateTimeFormat(locale,{timeZone:'Europe/Prague',day:'numeric',month:'long',year:'numeric'}).format(instant);
      assert.equal(dateText(stamp,lang),expected);
    }
    assert.equal(pragueDay(stamp),pragueEventDate(instant));
    assert.equal(dateText(stamp,'unknown'),dateText(stamp,'cs'));
  }
  assert.equal(pragueDay(timestamps.at(-1)),'2027-01-01');
  assert.throws(()=>pragueDay('invalid'),/Invalid publication/);
});

test('E33 local time still rejects gaps and ambiguous folds without an offset',()=>{
  assert.equal(localDateTime('2026-03-29T02:30'),null);
  assert.equal(localDateTime('2026-10-25T02:30'),null);
  for(const offset of ['+01:00','+02:00']){
    const stamp='2026-10-25T02:30:00'+offset;
    assert.equal(localDateTime(stamp),stamp);
  }
  assert.equal(localDateTime('2026-07-14T18:00'),'2026-07-14T18:00:00+02:00');
});
