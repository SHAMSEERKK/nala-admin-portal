import { useCallback } from "react";
import { useSearchParams } from "react-router";

/**
 * URL-driven overlays (rendered once by DiningOverlayHost in the admin layout):
 *   ?reservation=<id>                 open the reservation drawer
 *   ?open=<id>                        same (used by links from other pages)
 *   ?new=1[&start=<iso>][&override=1][&table=<id>][&walkin=1]   open the booking form
 */
export function useReservationLinks() {
  const [params, setParams] = useSearchParams();

  const openReservation = useCallback(
    (id: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("open");
          next.set("reservation", id);
          return next;
        },
        { replace: false },
      );
    },
    [setParams],
  );

  const newReservation = useCallback(
    (opts: { start?: string; override?: boolean; table?: string; walkIn?: boolean } = {}) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("new", "1");
        if (opts.start) next.set("start", opts.start);
        if (opts.override) next.set("override", "1");
        if (opts.table) next.set("table", opts.table);
        if (opts.walkIn) next.set("walkin", "1");
        return next;
      });
    },
    [setParams],
  );

  const closeOverlays = useCallback(() => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of ["reservation", "open", "new", "start", "override", "table", "walkin"])
        next.delete(key);
      return next;
    });
  }, [setParams]);

  return {
    reservationId: params.get("reservation") ?? params.get("open"),
    newForm:
      params.get("new") === "1"
        ? {
            start: params.get("start") ?? undefined,
            override: params.get("override") === "1",
            table: params.get("table") ?? undefined,
            walkIn: params.get("walkin") === "1",
          }
        : null,
    openReservation,
    newReservation,
    closeOverlays,
  };
}
