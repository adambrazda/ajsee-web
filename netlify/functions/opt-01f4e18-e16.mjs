import {getDeployStore} from '@netlify/blobs';
import {createIsolatedMemoryRuntime} from '../../prototypes/opt-01c/isolated-memory-runtime.mjs';
export default createIsolatedMemoryRuntime({mode:'e16',openStore:getDeployStore});
export const config={path:'/previews/opt-01f4e18/e16/',method:['GET','POST']};
