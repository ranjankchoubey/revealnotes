/**
 * floating-ui's useFloating with its ref setters lifted out of `refs`. The setters are stable callbacks, but
 * floating-ui types them as methods (which trips unbound-method) and the React Compiler lint reads `refs.x` in
 * render as touching a ref. Taking them out once, here, keeps every caller clean.
 */
import { useFloating as useFloatingBase, type ReferenceType, type UseFloatingOptions } from "@floating-ui/react";

export function useFloating<RT extends ReferenceType = ReferenceType>(options?: Partial<UseFloatingOptions>) {
  const {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- bound callbacks (useCallback) typed as methods
    refs: { setReference, setFloating, setPositionReference },
    ...rest
  } = useFloatingBase<RT>(options);
  return { ...rest, setReference, setFloating, setPositionReference };
}
