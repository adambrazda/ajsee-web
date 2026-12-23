// Explicit legacy catalog admission; no storage or network access.
import { validDeployId } from '../published-deploy.js';

function enabled(env) {
  return env.AJSEE_LEGACY_CATALOG_MODE === 'active';
}

export function legacySchedulerAllowed(deploy, env = process.env) {
  return enabled(env) && deploy?.context === 'production' &&
    deploy.published === true && validDeployId(deploy.id);
}

export function legacyHistoryAllowed(deploy, env = process.env) {
  return enabled(env) && deploy?.context === 'production' &&
    deploy.state === 'ready' && validDeployId(deploy.id) &&
    typeof deploy.publishedAt === 'string' &&
    Number.isFinite(Date.parse(deploy.publishedAt));
}
