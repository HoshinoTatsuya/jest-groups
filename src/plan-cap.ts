import { GROUP_DEFAULTS } from './constants/group-defaults.constant';

/** The group PLAN ceiling: the fact limit minus a margin for the growth of files since the previous run. */
export const planCap = (max: number, headroomShare: number = GROUP_DEFAULTS.HEADROOM_SHARE): number =>
  Math.max(1, max - Math.ceil(max * headroomShare));
