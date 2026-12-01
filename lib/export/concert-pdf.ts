import type { Concert } from "@/lib/domain/analytics";

function sanitizeFileNamePart(value: string) {
  return value.replace(/[\\/:*?"<>|]+/g, "").trim();
}

function proxiedUrl(originalUrl: string) {
  return `/api/export/image-proxy?url=${encodeURIComponent(originalUrl)}`;
}

function isCrossOrigin(url: string) {
  try {
    return new URL(url, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
}

// Firebase Storage and ad-platform creative CDNs generally don't send CORS
// headers permitting an arbitrary cross-origin `fetch()` — which is what
// html-to-image needs to inline an <img> or background-image as a data URI
// (separate from the CORS-free <img> display that already works fine on the
// page). Routing those URLs through our own same-origin proxy for the
// duration of the capture sidesteps that, then everything is restored.
function proxyCrossOriginImages(container: HTMLElement) {
  const restores: (() => void)[] = [];

  for (const img of Array.from(container.querySelectorAll("img"))) {
    const src = img.getAttribute("src");
    if (src && !src.startsWith("data:") && isCrossOrigin(src)) {
      img.setAttribute("src", proxiedUrl(src));
      restores.push(() => img.setAttribute("src", src));
    }
  }

  for (const element of Array.from(container.querySelectorAll<HTMLElement>("*"))) {
    const backgroundImage = element.style.backgroundImage;
    const match = backgroundImage.match(/url\((['"]?)(.*?)\1\)/);
    const url = match?.[2];
    if (url && !url.startsWith("data:") && isCrossOrigin(url)) {
      element.style.backgroundImage = `url("${proxiedUrl(url)}")`;
      restores.push(() => { element.style.backgroundImage = backgroundImage; });
    }
  }

  return () => { for (const restore of restores) restore(); };
}

// Rasterizes the given element (the concert page's own content, charts
// included) and tiles it across A4 pages — a screenshot-based PDF, not a
// hand-built one, so it matches whatever is actually on screen instead of
// needing every chart re-implemented in a PDF-native drawing API.
//
// html-to-image, not html2canvas: this app's design tokens are oklch()
// colors, and html2canvas re-implements CSS color parsing itself (it
// doesn't understand oklch/lab and throws "unsupported color function").
// html-to-image instead serializes the DOM into an SVG <foreignObject> and
// lets the browser's own renderer paint it, so any CSS color syntax the
// browser supports works with no special-casing.
export async function downloadConcertPdf(concert: Concert, container: HTMLElement) {
  const [{ toCanvas }, { jsPDF }] = await Promise.all([
    import("html-to-image"),
    import("jspdf"),
  ]);

  const backgroundColor = getComputedStyle(document.body).backgroundColor || "#ffffff";

  // `container` (.dashboard-main) is the page's own scroll container
  // (max-height + overflow-y: auto on desktop), so its visible box is only
  // one screenful tall — capturing it as-is only grabs whatever is currently
  // scrolled into view. Temporarily let it grow to its full content height
  // so html-to-image sees (and captures) everything, then restore it.
  const previousOverflow = container.style.overflow;
  const previousMaxHeight = container.style.maxHeight;
  container.style.overflow = "visible";
  container.style.maxHeight = "none";
  const restoreImages = proxyCrossOriginImages(container);

  let canvas: HTMLCanvasElement;
  try {
    canvas = await toCanvas(container, {
      pixelRatio: 2,
      backgroundColor,
      cacheBust: true,
      width: container.scrollWidth,
      height: container.scrollHeight,
      // Photos (event covers, avatars, ad creatives from Meta/Google CDNs) can
      // fail to fetch (CORS) or fail to decode once re-assigned as a data URI.
      // A fetch failure alone is already handled gracefully (falls back to
      // this placeholder with just a console.warn) — but the <img> itself can
      // still fire `onerror` afterwards, and without onImageErrorHandler that
      // rejects the whole capture with a bare Event, not an Error. Resolving
      // instead of rejecting there lets one bad image render blank without
      // failing the rest of the export.
      imagePlaceholder: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      onImageErrorHandler: () => undefined,
      // None of these interactive controls belong in a printed report: the
      // export/edit buttons at the top, and every "Ver todo" / "Agregar
      // foto" / "Añadir fuente" button (all share this one class) — the
      // galleries they'd expand are already forced open by the caller.
      filter: (node) => !(node instanceof HTMLElement && (
        node.classList.contains("dashboard-hero-actions") || node.classList.contains("concert-creatives-toggle")
      )),
    });
  } finally {
    restoreImages();
    container.style.overflow = previousOverflow;
    container.style.maxHeight = previousMaxHeight;
  }

  const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const imgWidth = pageWidth;
  const pageHeightPx = (pageHeight * canvas.width) / pageWidth;

  let renderedHeight = 0;
  let isFirstPage = true;
  while (renderedHeight < canvas.height) {
    const sliceHeight = Math.min(pageHeightPx, canvas.height - renderedHeight);
    const pageCanvas = document.createElement("canvas");
    pageCanvas.width = canvas.width;
    pageCanvas.height = sliceHeight;
    const context = pageCanvas.getContext("2d");
    if (!context) break;
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
    context.drawImage(canvas, 0, renderedHeight, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

    if (!isFirstPage) pdf.addPage();
    pdf.addImage(pageCanvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, imgWidth, (sliceHeight * imgWidth) / canvas.width);

    renderedHeight += sliceHeight;
    isFirstPage = false;
  }

  pdf.save(`${sanitizeFileNamePart(concert.displayName) || "evento"}.pdf`);
}
