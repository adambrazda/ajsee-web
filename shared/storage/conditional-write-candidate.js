// Candidate only: callers must stop on UNKNOWN, never blindly retry.
// Operation IDs must be unique per logical mutation and persisted by callers.
import { createHash } from 'node:crypto';
const digest = value => createHash('sha256').update(value).digest('hex');
const validTag = tag => typeof tag === 'string' && tag.trim().length > 0;
export async function conditionalWrite({store,key,data,operationId,previousEtag,create=false}) {
  if (!store || typeof key !== 'string' || !key || typeof operationId !== 'string' || !operationId.trim() ||
      (create ? previousEtag !== undefined : !validTag(previousEtag))) throw new TypeError('Invalid conditional write');
  const body = JSON.stringify(data);
  if (typeof body !== 'string') throw new TypeError('Invalid JSON payload');
  const hash = digest(body);
  let result;
  try {
    result = await store.set(key,body,{
      ...(create ? {onlyIfNew:true} : {onlyIfMatch:previousEtag}),
      metadata:{ajseeOperationId:operationId,ajseePayloadHash:hash}
    });
  } catch {
    // A transport failure does not prove that the write did not happen.
  }
  if (result?.modified === true && validTag(result.etag)) return {status:'COMMITTED',etag:result.etag};
  try {
    const current = await store.getWithMetadata(key,{type:'text',consistency:'strong'});
    if (current && validTag(current.etag) && current.metadata?.ajseeOperationId === operationId &&
        current.metadata?.ajseePayloadHash === hash && typeof current.data === 'string' && digest(current.data) === hash) {
      return {status:'RECOVERED',etag:current.etag};
    }
  } catch {
    // Fail closed on unavailable or invalid readback.
  }
  // Even modified:false may follow a committed write subsequently overwritten.
  // Without a durable operation ledger, a conflict cannot be proven here.
  return {status:'UNKNOWN'};
}
