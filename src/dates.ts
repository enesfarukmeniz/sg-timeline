import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek.js';
import utc from 'dayjs/plugin/utc.js';

dayjs.extend(utc);
dayjs.extend(isoWeek);

export {dayjs};
export type {Dayjs} from 'dayjs';

// 'YYYY-MM-DD' of a moment, in UTC
export const utcDay = (time: number | Date) => dayjs.utc(time).format('YYYY-MM-DD');
