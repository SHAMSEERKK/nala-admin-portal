import { ReservationDrawer } from "@/features/dining/components/ReservationDrawer";
import { ReservationFormModal } from "@/features/dining/components/ReservationFormModal";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";

/**
 * Renders the reservation drawer and booking form from URL params, so any page (tables,
 * timeline, time slots, conflict lists) can open them with a link. Mounted once in the
 * admin layout.
 */
export function DiningOverlayHost() {
  const { reservationId, newForm, openReservation, closeOverlays } = useReservationLinks();
  return (
    <>
      {reservationId && (
        <ReservationDrawer key={reservationId} id={reservationId} onClose={closeOverlays} />
      )}
      <ReservationFormModal
        open={Boolean(newForm) && !reservationId}
        initial={newForm ?? {}}
        onClose={closeOverlays}
        onCreated={(r) => {
          openReservation(r.id);
        }}
      />
    </>
  );
}
