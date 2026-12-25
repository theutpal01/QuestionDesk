import { useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { Button } from './Button';

/**
 * A date and time as `YYYY-MM-DDTHH:mm`, or empty for none. It knows nothing of
 * time zones: convert with `lib/zoned-time.ts`, and name the zone in the label.
 * With `dateOnly` it is `YYYY-MM-DD`.
 */
export function DateTimeField({
  value,
  onChange,
  label,
  defaultTime = '00:00',
  dateOnly = false,
  id,
  ...aria
}: {
  value: string;
  onChange: (value: string) => void;
  /** Names the time and clear controls, as in "Deadline". */
  label: string;
  /** The time to start from when a date is picked first. */
  defaultTime?: string;
  dateOnly?: boolean;
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <Input
        {...aria}
        id={id}
        type={dateOnly ? 'date' : 'datetime-local'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );

  const [day = '', time = ''] = value.split('T');
  const [year, month, date] = day.split('-').map(Number);
  const selected = day ? new Date(year!, month! - 1, date) : undefined;
  return (
    <div className="flex items-center gap-2">
      <Popover modal open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          {...aria}
          id={id}
          type="button"
          data-value={value}
          className={cn(
            'flex h-10.5 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-card px-3 text-left text-[15px] whitespace-nowrap outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive',
            !selected && 'text-muted-foreground',
          )}
        >
          <CalendarDays
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="truncate">
            {selected
              ? selected.toLocaleDateString(undefined, { dateStyle: 'medium' })
              : 'Pick a date'}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <Calendar
            autoFocus
            mode="single"
            selected={selected}
            {...(selected ? { defaultMonth: selected } : {})}
            onSelect={(next) => {
              // Choosing the same day again keeps it; the cross clears it.
              if (next) {
                const pad = (part: number) => String(part).padStart(2, '0');
                onChange(
                  `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}${dateOnly ? '' : `T${time || defaultTime}`}`,
                );
              }
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {selected && (
        <>
          {!dateOnly && (
            <Input
              type="time"
              className="w-auto"
              aria-label={`${label} time`}
              value={time}
              onChange={(event) =>
                event.target.value && onChange(`${day}T${event.target.value}`)
              }
            />
          )}
          <Button
            variant="quiet"
            size="icon"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => onChange('')}
          >
            <X />
          </Button>
        </>
      )}
    </div>
  );
}
