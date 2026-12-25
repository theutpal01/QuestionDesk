import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

export type ChoiceOption = {
  value: string;
  label: string;
  disabled?: boolean;
};
type Props = {
  value: string;
  onChange: (value: string) => void;
  options: readonly ChoiceOption[];
  /** Shown while nothing is chosen. */
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string | undefined;
};

/** Longer lists get a search box. */
const SEARCH_FROM = 12;
// The menu cannot hold an empty value, so "any" travels under another name.
const EMPTY = '\u0000empty';

/**
 * Picks one of a list. Phones and tablets get their own picker; larger screens
 * get a menu, with a search box once the list is long.
 */
export function Choice(props: Props) {
  const isMobile = useIsMobile();
  const {
    value,
    onChange,
    options,
    placeholder = 'Choose…',
    className,
    ...control
  } = props;
  if (isMobile)
    return (
      <NativeSelect
        {...control}
        className={className}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {!options.some((option) => option.value === value) && (
          <NativeSelectOption value={value} disabled>
            {placeholder}
          </NativeSelectOption>
        )}
        {options.map((option) => (
          <NativeSelectOption
            key={option.value}
            value={option.value}
            disabled={option.disabled ?? false}
          >
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    );
  if (options.length >= SEARCH_FROM) return <SearchableChoice {...props} />;

  const known = options.some((option) => option.value === value);
  return (
    <Select
      value={known ? value || EMPTY : ''}
      onValueChange={(next) => next && onChange(next === EMPTY ? '' : next)}
      disabled={control.disabled ?? false}
    >
      <SelectTrigger {...control} className={className} data-value={value}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value || EMPTY}
            disabled={option.disabled ?? false}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SearchableChoice({
  value,
  onChange,
  options,
  placeholder = 'Choose…',
  className,
  ...control
}: Props) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value);
  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        {...control}
        type="button"
        role="combobox"
        aria-expanded={open}
        data-value={value}
        className={cn(
          'flex h-10.5 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-[15px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive',
          !chosen && 'text-muted-foreground',
          className,
        )}
      >
        <span className="min-w-0 truncate">{chosen?.label ?? placeholder}</span>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground opacity-50"
          aria-hidden="true"
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-64 p-0"
      >
        <Command defaultValue={chosen?.label ?? ''}>
          <CommandInput placeholder="Search" />
          <CommandList>
            <CommandEmpty>No matches.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.label}
                  keywords={[option.value]}
                  disabled={option.disabled ?? false}
                  onSelect={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 truncate">{option.label}</span>
                  {option.value === value && (
                    <Check className="ml-auto" aria-hidden="true" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
