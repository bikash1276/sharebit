import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const activeMaps = new Map();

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
    "><span style="transform:rotate(45deg);font-size:11px;font-weight:800;font-family:Plus Jakarta Sans,sans-serif;">${label || '●'}</span></div>`,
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

  const first = donations[0] || { lat: 12.9716, lng: 77.5946 };
  const map = L.map(el, { scrollWheelZoom: false }).setView([first.lat, first.lng], 12);
  addTileLayer(map);

  const bounds = [];
  donations.forEach((d) => {
    if (!Number.isFinite(d.lat) || !Number.isFinite(d.lng)) return;
    bounds.push([d.lat, d.lng]);
    const color =
      d.status === 'available' ? '#1e4d3b' : d.status === 'accepted' ? '#256178' : '#7b847d';
    const marker = L.marker([d.lat, d.lng], {
      icon: makePinIcon(color, String(d.servings || '•'))
    }).addTo(map);

    const safeTitle = String(d.title).replace(/[<>&]/g, '');
    const safeAddr = String(d.addressLabel).replace(/[<>&]/g, '');
    const statusLabel =
      d.status === 'available' ? 'Available' : d.status === 'accepted' ? 'Accepted' : 'Picked Up';

    marker.bindPopup(`
      <div style="font-family:Plus Jakarta Sans,sans-serif;min-width:210px;">
        <img src="${d.imageUrl}" alt="${safeTitle}" style="width:100%;height:96px;object-fit:cover;border-radius:8px;margin-bottom:8px;" />
        <div style="font-size:11px;font-weight:700;color:${color};text-transform:uppercase;">${statusLabel} · ${d.servings} servings</div>
        <div style="font-size:14px;font-weight:700;margin:2px 0 4px;">${safeTitle}</div>
        <div style="font-size:12px;color:#566059;margin-bottom:4px;">${safeAddr}</div>
        <div style="font-size:11px;color:#7b847d;margin-bottom:8px;">GPS: ${d.lat}, ${d.lng} · By ${d.pickupDate} ${d.pickupTime}</div>
        <button data-map-open-id="${d.id}" style="width:100%;padding:7px 10px;border:none;border-radius:8px;background:#1e4d3b;color:#fff;font-weight:700;font-size:12px;cursor:pointer;">
          ${d.status === 'available' ? 'View &amp; Accept' : 'View Pickup GPS'}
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

  const startLat = Number.isFinite(lat) ? lat : 12.9784;
  const startLng = Number.isFinite(lng) ? lng : 77.6408;

  const map = L.map(el, { scrollWheelZoom: false }).setView([startLat, startLng], 13);
  addTileLayer(map);

  let marker = L.marker([startLat, startLng], {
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
      if (!Number.isFinite(nextLat) || !Number.isFinite(nextLng)) return;
      marker.setLatLng([nextLat, nextLng]);
      map.setView([nextLat, nextLng], 14);
    }
  };
}

export function renderSinglePinMap(containerId, { lat, lng, title = 'Pickup Location' }) {
  const el = document.getElementById(containerId);
  if (!el) return null;
  destroyMap(containerId);

  const map = L.map(el, { scrollWheelZoom: false }).setView([lat, lng], 15);
  addTileLayer(map);
  const marker = L.marker([lat, lng], {
    icon: makePinIcon('#1e4d3b', 'GPS')
  }).addTo(map);
  marker.bindPopup(`<strong>${String(title).replace(/[<>&]/g, '')}</strong><br/>${lat}, ${lng}`).openPopup();

  activeMaps.set(containerId, map);
  setTimeout(() => map.invalidateSize(), 140);
  return map;
}
