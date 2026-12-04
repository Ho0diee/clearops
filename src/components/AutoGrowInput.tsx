import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';

export interface AutoGrowInputProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'rows'> {
  value: string;
  onChange: (value: string) => void;
  onSubmitEnter?: () => void;
  moveCursorToEndOnMount?: boolean;
}

export const AutoGrowInput = forwardRef<HTMLTextAreaElement, AutoGrowInputProps>(
  function AutoGrowInput(
    {
      value,
      onChange,
      onSubmitEnter,
      moveCursorToEndOnMount = false,
      onKeyDown,
      className = '',
      ...rest
    },
    forwardedRef,
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    useImperativeHandle(forwardedRef, () => innerRef.current as HTMLTextAreaElement);

    const syncHeight = () => {
      const el = innerRef.current;
      if (!el) return;
      el.style.height = '0px';
      el.style.height = `${el.scrollHeight}px`;
    };

    useLayoutEffect(() => {
      syncHeight();
    }, [value]);

    useEffect(() => {
      const el = innerRef.current;
      if (moveCursorToEndOnMount && el) {
        const len = el.value.length;
        try {
          el.setSelectionRange(len, len);
        } catch {
          /* ignore */
        }
      }
      const handleResize = () => syncHeight();
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, [moveCursorToEndOnMount]);

    return (
      <textarea
        ref={innerRef}
        rows={1}
        enterKeyHint="done"
        className={`tt-autogrow ${className}`.trim()}
        value={value}
        onChange={(e) => {
          const cleaned = e.target.value.replace(/\r?\n/g, ' ');
          onChange(cleaned);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (onSubmitEnter) {
              onSubmitEnter();
            } else {
              innerRef.current?.blur();
            }
          }
          onKeyDown?.(e);
        }}
        {...rest}
      />
    );
  },
);
