import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { DEFAULT_MAP_CENTER } from './config.js';
import { getEffectiveDonationStatus, getStatusMeta } from './store.js';

const activeMaps = new Map();

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function destroyMap(containerId) {
  const existing = activeMaps.get(containerId);
  if (existing) {
    try {
      existing.remove();
    } catch {
      // ignore cleanup error
    }
    activeMaps.delete(containerId);
  }
}

function makePinIcon(color = '#1e4d3b', label = '') {
  return L.divIcon({
    className: 'sharebite-pin-wrapper',
    html: `<div style="
      display:flex;align-items:center;justify-content:center;
      width:30px;height:30px;border-radius:50% 50% 50% 4px;
      background:${color};color:#fff;transform:rotate(-45deg);
      border:2.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);
    "><span style="transform:rotate(45deg);font-size:11px;font-weight:800;font-family:Plus Jakarta Sans,sans-serif;">${escapeHtml(label || '●')}</span></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 30],
    popupAnchor: [0, -28]
  });
}

function addTileLayer(map) {
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(map);
}

export function renderFeedMap(containerId, donations, { onSelectDonation } = {}) {
  const el = document.getElementById(containerId);
  if (!el) return null;
  destroyMap(containerId);

  const pinned = donations.filter(
    (d) => Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))
  );
  const first = pinned[0]
    ? { lat: Number(pinned[0].latitude), lng: Number(pinned[0].longitude) }
    : DEFAULT_MAP_CENTER;

  const map = L.map(el, { scrollWheelZoom: false }).setView([first.lat, first.lng], pinned.length ? 12 : 5);
  addTileLayer(map);

  const bounds = [];
  pinned.forEach((d) => {
    const lat = Number(d.latitude);
    const lng = Number(d.longitude);
    bounds.push([lat, lng]);
    const effStatus = getEffectiveDonationStatus(d);
    const meta = getStatusMeta(effStatus);
    const color =
      effStatus === 'available'
        ? '#1e4d3b'
        : effStatus === 'pending_pickup' || effStatus === 'accepted'
        ? '#256178'
        : '#7b847d';

    const marker = L.marker([lat, lng], {
      icon: makePinIcon(color, String(d.quantity_available ?? '•'))
    }).addTo(map);

    const imgHtml = d.image_url
      ? `<img src="${escapeHtml(d.image_url)}" alt="${escapeHtml(d.title)}" style="width:100%;height:96px;object-fit:cover;border-radius:8px;margin-bottom:8px;" />`
      : '';

    marker.bindPopup(`
      <div style="font-family:Plus Jakarta Sans,sans-serif;min-width:210px;">
        ${imgHtml}
        <div style="font-size:11px;font-weight:700;color:${color};text-transform:uppercase;">${escapeHtml(meta.label)} · ${escapeHtml(d.quantity_available)} ${escapeHtml(d.quantity_unit)}</div>
        <div style="font-size:14px;font-weight:700;margin:2px 0 4px;">${escapeHtml(d.title)}</div>
        <div style="font-size:12px;color:#566059;margin-bottom:8px;">${escapeHtml(d.pickup_address)}</div>
        <button data-map-open-id="${escapeHtml(d.id)}" style="width:100%;padding:7px 10px;border:none;border-radius:8px;background:#1e4d3b;color:#fff;font-weight:700;font-size:12px;cursor:pointer;">
          View Details
        </button>
      </div>
    `);
  });

  if (bounds.length > 1) {
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
  }

  map.on('popupopen', (e) => {
    const node = e.popup.getElement();
    const btn = node?.querySelector('[data-map-open-id]');
    if (btn && onSelectDonation) {
      btn.addEventListener('click', () => {
        onSelectDonation(btn.getAttribute('data-map-open-id'));
      });
    }
  });

  activeMaps.set(containerId, map);
  setTimeout(() => map.invalidateSize(), 120);
  return map;
}

export function renderPickerMap(containerId, { lat, lng, onPick }) {
  const el = document.getElementById(containerId);
  if (!el) return null;
  destroyMap(containerId);

  const startLat = Number.isFinite(Number(lat)) ? Number(lat) : DEFAULT_MAP_CENTER.lat;
  const startLng = Number.isFinite(Number(lng)) ? Number(lng) : DEFAULT_MAP_CENTER.lng;

  const map = L.map(el, { scrollWheelZoom: false }).setView([startLat, startLng], 13);
  addTileLayer(map);

  const marker = L.marker([startLat, startLng], {
    draggable: true,
    icon: makePinIcon('#c85a32', '★')
  }).addTo(map);

  const notify = (nextLat, nextLng) => {
    if (onPick) {
      onPick(Number(nextLat.toFixed(6)), Number(nextLng.toFixed(6)));
    }
  };

  marker.on('dragend', () => {
    const pos = marker.getLatLng();
    notify(pos.lat, pos.lng);
  });

  map.on('click', (e) => {
    marker.setLatLng(e.latlng);
    notify(e.latlng.lat, e.latlng.lng);
  });

  activeMaps.set(containerId, map);
  setTimeout(() => map.invalidateSize(), 140);

  return {
    setCoords(nextLat, nextLng) {
      if (!Number.isFinite(Number(nextLat)) || !Number.isFinite(Number(nextLng))) return;
      marker.setLatLng([Number(nextLat), Number(nextLng)]);
      map.setView([Number(nextLat), Number(nextLng)], 14);
    }
  };
}

export function renderSinglePinMap(containerId, { lat, lng, title = 'Pickup Location' }) {
  const el = document.getElementById(containerId);
  if (!el || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return null;
  destroyMap(containerId);

  const nLat = Number(lat);
  const nLng = Number(lng);
  const map = L.map(el, { scrollWheelZoom: false }).setView([nLat, nLng], 15);
  addTileLayer(map);
  const marker = L.marker([nLat, nLng], {
    icon: makePinIcon('#1e4d3b', 'GPS')
  }).addTo(map);
  marker.bindPopup(`<strong>${escapeHtml(title)}</strong><br/>${nLat}, ${nLng}`).openPopup();

  activeMaps.set(containerId, map);
  setTimeout(() => map.invalidateSize(), 140);
  return map;
}
