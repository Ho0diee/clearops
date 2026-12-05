import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';

export interface AutoGrowInputProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'rows'> {
  value: string;
  onChange: (value: string) => void;
  onSubmitEnter?: () => void;
  moveCursorToEndOnMount?: boolean;
  /** Allow line breaks (Enter inserts a newline instead of submitting). */
  multiline?: boolean;
}

export const AutoGrowInput = forwardRef<HTMLTextAreaElement, AutoGrowInputProps>(
  function AutoGrowInput(
    {
      value,
      onChange,
      onSubmitEnter,
      moveCursorToEndOnMount = false,
      multiline = false,
      onKeyDown,
      className = '',
      ...rest
    },
    forwardedRef,
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const lastWidthRef = useRef<number>(0);

    useImperativeHandle(forwardedRef, () => innerRef.current as HTMLTextAreaElement);

    const syncHeight = () => {
      const el = innerRef.current;
      if (!el) return;
      const scroller = el.closest('.tt-main') as HTMLElement | null;
      const prevScrollTop = scroller ? scroller.scrollTop : window.scrollY;
      el.style.height = '0px';
      el.style.height = `${el.scrollHeight}px`;
      lastWidthRef.current = el.clientWidth;
      if (scroller) {
        if (scroller.scrollTop !== prevScrollTop) {
          scroller.scrollTop = prevScrollTop;
        }
      } else if (window.scrollY !== prevScrollTop) {
        window.scrollTo(0, prevScrollTop);
      }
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
      const handleResize = () => {
        const cur = innerRef.current;
        if (cur && cur.clientWidth !== lastWidthRef.current) {
          syncHeight();
        }
      };
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, [moveCursorToEndOnMount]);

    return (
      <textarea
        ref={innerRef}
        rows={1}
        enterKeyHint={multiline ? 'enter' : 'done'}
        className={`tt-autogrow ${className}`.trim()}
        value={value}
        onChange={(e) => {
          onChange(multiline ? e.target.value : e.target.value.replace(/\r?\n/g, ' '));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !multiline) {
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
