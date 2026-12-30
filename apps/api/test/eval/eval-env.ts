// The evaluation uses the AI engine from .env (or EVAL_LLM_PROVIDER), unlike the normal tests,
// which always use the free built-in engine.
import 'dotenv/config';

const provider = process.env.EVAL_LLM_PROVIDER ?? process.env.LLM_PROVIDER ?? 'rules';
await import('../env-setup.js');
process.env.LLM_PROVIDER = provider;
