import {dailySlot} from '../../shared/daily-refresh-schedule.js';
import {validRunId} from '../../shared/daily-refresh.js';
import {validDeployId} from '../../shared/published-deploy.js';

// Offline coordinator only. No scheduler registration, network or default stores.
export function createDailyDataRefresh({publication,prepare,validate,clock,codeDeployId}){
 if(!validDeployId(codeDeployId)||typeof prepare!=='function'||typeof validate!=='function'||typeof clock!=='function')throw Error('Explicit isolated dependencies required');
 return async function refresh(runId){
  if(!validRunId(runId))throw Error('Invalid run identity');
  const startedAt=clock(),slot=dailySlot(startedAt),expected=await publication.pointer();
  const baseline=await publication.read(),after=await publication.pointer();
  if(after.id!==expected.id||after.revision!==expected.revision|| (baseline?.id??null)!==expected.id)return {status:'conflict'};
  if(!baseline)throw Error('Verified baseline required');
  const prior=JSON.parse(baseline.files['refresh-status.json']);
  if(prior.version===2&&prior.slot>=slot)return {status:'already-covered'};
  const identity=Object.freeze({codeDeployId,runId,slot,startedAt,parent:expected.id,revision:expected.revision+1});
  const files=Object.freeze({...await prepare({baseline:structuredClone(baseline),identity})});
  if(await validate({files,baseline:structuredClone(baseline),identity})!==true)throw Error('Candidate rejected');
  if(clock()<startedAt||dailySlot(clock())!==slot)throw Error('Refresh window changed');
  const candidate=await publication.stage({...files,'refresh-status.json':JSON.stringify({version:2,...identity,generatedAt:new Date(clock()).toISOString()})},expected.id);
  // A thrown activation is ambiguous: propagate, never retry.
  if(!await publication.activate(candidate,expected))return {status:'conflict'};
  return {status:'activated',dataReleaseId:candidate,revision:identity.revision,runId};
 };
}
