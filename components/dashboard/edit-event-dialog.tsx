"use client";

import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { Artist, Concert } from "@/lib/domain/analytics";
import { getFirebaseIdToken } from "@/lib/firebase/client";
import { AvatarPhotoField } from "./avatar-photo-field";
import { useConfirmDialog } from "./confirm-dialog";
import { NamePatternsInput } from "./name-patterns-input";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

function validatePhoto(file: File | undefined) {
  if (!file) return null;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "La foto debe ser JPG, PNG o WEBP";
  if (file.size > MAX_PHOTO_BYTES) return "La foto no puede pesar más de 5MB";
  return null;
}

export function EditEventDialog({
  dialogRef,
  organizationId,
  projectId,
  artist,
  concert,
  onArtistUpdated,
  onArtistDeleted,
  onConcertUpdated,
  onConcertDeleted,
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  organizationId: string;
  projectId: string;
  artist?: Artist;
  concert?: Concert;
  onArtistUpdated: (artist: Artist) => void;
  onConcertUpdated: (concert: Concert) => void;
  onArtistDeleted?: (artistId: string) => void;
  onConcertDeleted?: (concertId: string) => void;
}) {
  const [artistName, setArtistName] = useState(artist?.displayName ?? "");
  const [artistPhoto, setArtistPhoto] = useState<File | undefined>();
  const [artistSubmitting, setArtistSubmitting] = useState(false);
  const [artistError, setArtistError] = useState<string | null>(null);
  const [artistDeleting, setArtistDeleting] = useState(false);
  const { confirm, element: confirmDialog } = useConfirmDialog();

  const [concertName, setConcertName] = useState(concert?.displayName ?? "");
  const [eventDate, setEventDate] = useState(concert?.eventDate ?? "");
  const [returnPercent, setReturnPercent] = useState(concert?.returnPercent !== undefined ? String(concert.returnPercent) : "");
  const [namePatterns, setNamePatterns] = useState<string[]>(concert?.namePatterns ?? []);
  const [eventPhoto, setEventPhoto] = useState<File | undefined>();
  const [concertSubmitting, setConcertSubmitting] = useState(false);
  const [concertError, setConcertError] = useState<string | null>(null);
  const [concertDeleting, setConcertDeleting] = useState(false);

  // Re-sync the form whenever the dialog is pointed at a different artist or
  // concert (a different selection was made, or the dialog re-opened).
  useEffect(() => {
    setArtistName(artist?.displayName ?? "");
    setArtistPhoto(undefined);
    setArtistError(null);
  }, [artist?.id, artist?.displayName]);
  useEffect(() => {
    setConcertName(concert?.displayName ?? "");
    setEventDate(concert?.eventDate ?? "");
    setReturnPercent(concert?.returnPercent !== undefined ? String(concert.returnPercent) : "");
    setNamePatterns(concert?.namePatterns ?? []);
    setEventPhoto(undefined);
    setConcertError(null);
  }, [concert?.id, concert?.displayName, concert?.eventDate, concert?.returnPercent, concert?.namePatterns]);

  async function submitArtist(event: FormEvent) {
    event.preventDefault();
    if (!artist) return;
    const photoIssue = validatePhoto(artistPhoto);
    if (photoIssue) {
      setArtistError(photoIssue);
      return;
    }
    setArtistSubmitting(true);
    setArtistError(null);
    try {
      const token = await getFirebaseIdToken();
      const body = new FormData();
      body.set("id", artist.id);
      body.set("organizationId", organizationId);
      body.set("projectId", projectId);
      body.set("displayName", artistName);
      if (artistPhoto) body.set("photo", artistPhoto);
      const response = await fetch("/api/artists", {
        method: "PATCH",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No fue posible actualizar el artista");
      onArtistUpdated(payload.data);
      setArtistPhoto(undefined);
    } catch (reason) {
      setArtistError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setArtistSubmitting(false);
    }
  }

  async function deleteArtist() {
    if (!artist) return;
    const confirmed = await confirm(
      `¿Borrar a "${artist.displayName}"? Esta acción no se puede deshacer.`,
      "Borrar artista",
    );
    if (!confirmed) return;
    setArtistDeleting(true);
    setArtistError(null);
    try {
      const token = await getFirebaseIdToken();
      const params = new URLSearchParams({ id: artist.id, organizationId, projectId });
      const response = await fetch(`/api/artists?${params}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No fue posible borrar el artista");
      onArtistDeleted?.(artist.id);
      dialogRef.current?.close();
    } catch (reason) {
      setArtistError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setArtistDeleting(false);
    }
  }

  async function submitConcert(event: FormEvent) {
    event.preventDefault();
    if (!concert) return;
    const photoIssue = validatePhoto(eventPhoto);
    if (photoIssue) {
      setConcertError(photoIssue);
      return;
    }
    setConcertSubmitting(true);
    setConcertError(null);
    try {
      const token = await getFirebaseIdToken();
      const body = new FormData();
      body.set("id", concert.id);
      body.set("organizationId", organizationId);
      body.set("projectId", projectId);
      body.set("artistId", concert.artistId);
      body.set("displayName", concertName);
      body.set("namePatterns", JSON.stringify(namePatterns));
      if (eventDate) body.set("eventDate", eventDate);
      if (returnPercent) body.set("returnPercent", returnPercent);
      if (eventPhoto) body.set("photo", eventPhoto);
      const response = await fetch("/api/concerts", {
        method: "PATCH",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No fue posible actualizar el evento");
      onConcertUpdated(payload.data);
      setEventPhoto(undefined);
    } catch (reason) {
      setConcertError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setConcertSubmitting(false);
    }
  }

  async function deleteConcert() {
    if (!concert) return;
    const confirmed = await confirm(
      `¿Borrar el evento "${concert.displayName}"? Esta acción no se puede deshacer.`,
      "Borrar evento",
    );
    if (!confirmed) return;
    setConcertDeleting(true);
    setConcertError(null);
    try {
      const token = await getFirebaseIdToken();
      const params = new URLSearchParams({ id: concert.id, organizationId, projectId });
      const response = await fetch(`/api/concerts?${params}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No fue posible borrar el evento");
      onConcertDeleted?.(concert.id);
      dialogRef.current?.close();
    } catch (reason) {
      setConcertError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setConcertDeleting(false);
    }
  }

  if (!artist) return null;

  return (
    <dialog
      ref={dialogRef}
      className="event-dialog"
      aria-labelledby="edit-event-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
    >
      <div className="event-dialog-heading">
        <h2 id="edit-event-title">Editar {concert ? "evento" : "artista"}</h2>
        <button type="button" aria-label="Cerrar" onClick={() => dialogRef.current?.close()}><X className="size-4" /></button>
      </div>
      {confirmDialog}
      <div className="concert-admin-forms">
        <form className="auth-field" onSubmit={submitArtist}>
          <span>Artista</span>
          <div className="identity-row">
            <AvatarPhotoField label="Foto del artista" currentUrl={artist.photoUrl} onFileChange={setArtistPhoto} />
            <input value={artistName} onChange={(event) => setArtistName(event.target.value)} placeholder="Ej. Reykon" required />
          </div>
          <div className="artist-form-actions">
            <button className="auth-submit" type="submit" disabled={artistSubmitting || !artistName.trim()}>
              {artistSubmitting ? "Guardando…" : "Guardar artista"}
            </button>
            <button
              type="button"
              className="artist-delete-button"
              onClick={deleteArtist}
              disabled={artistDeleting}
              aria-label="Borrar artista"
              title="Borrar artista"
            >
              {artistDeleting ? "Borrando…" : "Borrar artista"}
            </button>
          </div>
          {artistError && <small className="auth-error" aria-live="polite">{artistError}</small>}
        </form>

        {concert && (
          <form className="auth-field" onSubmit={submitConcert}>
            <span>Evento</span>
            <div className="identity-row">
              <AvatarPhotoField label="Foto del evento" currentUrl={concert.photoUrl} onFileChange={setEventPhoto} />
              <input value={concertName} onChange={(event) => setConcertName(event.target.value)} placeholder="Ej. Reykon — Bogotá 27 Jul" required />
            </div>
            <div className="manual-source-grid">
              <label className="auth-field">
                <span>Fecha del evento (opcional)</span>
                <input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
              </label>
              <label className="auth-field">
                <span>% de retorno (opcional)</span>
                <input
                  inputMode="decimal"
                  value={returnPercent}
                  onChange={(event) => setReturnPercent(event.target.value)}
                  placeholder="Ej. 60 (predeterminado)"
                />
              </label>
            </div>
            <label className="auth-field name-patterns-field">
              <span>Patrones de nombre de campaña</span>
              <NamePatternsInput value={namePatterns} onChange={setNamePatterns} />
            </label>
            <div className="artist-form-actions">
              <button
                className="auth-submit"
                type="submit"
                disabled={concertSubmitting || !concertName.trim() || !namePatterns.length}
              >
                {concertSubmitting ? "Guardando…" : "Guardar evento"}
              </button>
              <button
                type="button"
                className="artist-delete-button"
                onClick={deleteConcert}
                disabled={concertDeleting}
                aria-label="Borrar evento"
                title="Borrar evento"
              >
                {concertDeleting ? "Borrando…" : "Borrar evento"}
              </button>
            </div>
            {concertError && <small className="auth-error" aria-live="polite">{concertError}</small>}
          </form>
        )}
      </div>
    </dialog>
  );
}
