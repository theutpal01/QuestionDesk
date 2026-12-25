function dateTimePartsInZone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}
/** A local date and time in a zone, as `YYYY-MM-DDTHH:mm`, to a UTC time. */
export function zonedToIso(value: string, timezone: string): string | null {
  if (!value) return null;
  const [date, time] = value.split('T');
  const [year, month, day] = (date ?? '').split('-').map(Number);
  const [hour, minute] = (time ?? '').split(':').map(Number);
  const target = {
    year: year!,
    month: month!,
    day: day!,
    hour: hour!,
    minute: minute!,
    second: 0,
  };
  const targetMs = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
  );
  let guess = targetMs;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = dateTimePartsInZone(new Date(guess), timezone);
    guess +=
      targetMs -
      Date.UTC(
        local.year,
        local.month - 1,
        local.day,
        local.hour,
        local.minute,
        local.second,
      );
  }
  const final = dateTimePartsInZone(new Date(guess), timezone);
  if (
    final.year !== target.year ||
    final.month !== target.month ||
    final.day !== target.day ||
    final.hour !== target.hour ||
    final.minute !== target.minute
  ) {
    throw new Error(
      `That local time does not exist in ${timezone}. Choose a time outside the daylight-saving transition.`,
    );
  }
  return new Date(guess).toISOString();
}

/** The reverse of `zonedToIso`. Empty while the zone is not a real one. */
export function isoToZoned(value: string | null, timezone: string): string {
  if (!value) return '';
  let parts: ReturnType<typeof dateTimePartsInZone>;
  try {
    parts = dateTimePartsInZone(new Date(value), timezone);
  } catch {
    return '';
  }
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

// Browsers still list these under their former names.
const RENAMED: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
};

/** Time zones to choose from, always including the one already saved. */
export function timeZones(current: string): string[] {
  const known = Intl.supportedValuesOf('timeZone').map(
    (zone) => RENAMED[zone] ?? zone,
  );
  return [...new Set([...known, 'UTC', ...(current ? [current] : [])])].sort();
}
