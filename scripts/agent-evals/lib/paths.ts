import path from 'path';
import { fileURLToPath } from 'url';

export const EVAL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.join(EVAL_DIR, '../..');
export const TASKS_DIR = path.join(EVAL_DIR, 'tasks');
