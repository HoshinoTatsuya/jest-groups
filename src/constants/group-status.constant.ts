import { deepFreeze } from '../deep-freeze';

/** The group outcome in the run state: resuming uses it to choose what to run again. */
export const GROUP_STATUS = {
  passed: 'passed',
  failed: 'failed',
  interrupted: 'interrupted',
  notRun: 'not-run',
} as const;

deepFreeze(GROUP_STATUS);
