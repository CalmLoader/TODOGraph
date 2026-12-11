import { useEffect, useRef, type TextareaHTMLAttributes } from 'react';

interface AutoResizeTextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows'> {
  value: string;
  minHeight?: number;
}

export function AutoResizeTextarea({
  value,
  minHeight = 28,
  style,
  autoFocus,
  ...rest
}: AutoResizeTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [value, minHeight]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !autoFocus) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
    el.style.height = 'auto';
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [autoFocus, minHeight]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      style={{
        overflow: 'hidden',
        resize: 'none',
        ...style
      }}
      {...rest}
    />
  );
}
