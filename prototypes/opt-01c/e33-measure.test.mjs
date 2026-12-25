import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyDay} from './e33-measure.mjs';
import {E22_RELEASE_DIGESTS} from './daily-isolation.mjs';

test('E33 requires reference digest, zero calls and a valid high-water mark for each day',()=>{
  for(const day of [1,2,3,4]){
    const report={selected:300,artifactDigest:E22_RELEASE_DIGESTS[day-1],processPeakRssBytes:500};
    const w={day,integrity:'pass',cas:day+1,evidenceBuilds:day*3,externalCalls:0,translationCalls:0,peakRssBytes:501,report};
    assert.equal(verifyDay(w,day).parity,true);
    for(const delta of [{report:{...report,artifactDigest:'wrong'}},{day:0},{peakRssBytes:499},
      {report:{...report,selected:299}},{translationCalls:1},{externalCalls:1},{cas:0},{evidenceBuilds:0}]){
      assert.throws(()=>verifyDay({...w,...delta},day),/parity/);
    }
  }
});
