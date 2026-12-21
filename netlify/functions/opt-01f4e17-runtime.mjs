import {getDeployStore} from '@netlify/blobs';
import {createMemoryRuntime} from '../../prototypes/opt-01c/memory-runtime.mjs';
export default createMemoryRuntime({openStore:getDeployStore});
export const config={path:'/previews/opt-01f4e17-runtime/',method:['GET','POST']};
