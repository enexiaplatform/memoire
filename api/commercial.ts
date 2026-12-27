import { enexiaExchange } from './_enexiaExchange.js';
import { enexiaAuth } from './_enexiaAuth.js';
import { stagingAttestation, stagingBindings } from "./_stagingAttestation.js";
import { createCommercialHandler, createAutomationHandler, createAutomationWorker } from "../.memoire-server/commercial.mjs";
import { createAiChatHandler } from "./_aiChat.js";

import { createPlanCompletionHandler } from "./_planCompletion.js";

const planCompletion = createPlanCompletionHandler();
const commercial = createCommercialHandler();
const chat = createAiChatHandler();
const automations = createAutomationHandler();
const automationWorker = createAutomationWorker();

// Optional chat shares the existing function slot to retain the Hobby cap.
export default function handler(req: any, res: any) {
  if (req.query?.resource === 'staging-attestation') {
    res.setHeader('Cache-Control', 'no-store');
    const result = stagingAttestation(req);
    return result ? res.status(200).json(result) : res.status(404).end();
  }
  if (process.env.MEMOIRE_STAGING_ATTESTATION === 'true' && !stagingBindings()) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ status: 'staging_scope_unavailable' });
  }
  if (['enexia-capabilities', 'enexia-resolve', 'enexia-events', 'enexia-workflow', 'enexia-center',
    'enexia-search', 'enexia-selection', 'enexia-links', 'enexia-insights', 'enexia-copilot', 'enexia-agents', 'enexia-analytics'].includes(req.query?.resource)) {
    return enexiaExchange(req, res);
  }
  if (['enexia-admin', 'enexia-directory', 'enexia-start', 'enexia-exchange'].includes(req.query?.resource)) {
    return enexiaAuth(req, res);
  }
  if (req.query?.resource === 'plan-completion') return planCompletion(req, res);
  if (req.query?.resource === 'automations') return automations(req, res);
  if (req.query?.resource === 'automation-worker') return automationWorker(req, res);
  return req.query?.resource === "ai-chat"
    ? chat(req, res)
    : commercial(req, res);
}
