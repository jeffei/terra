export const SQM_PER_MU = 2000 / 3;

export function pixelToLonLat(px, py, width, height, bounds) {
  const u = width > 0 ? px / width : 0;
  const v = height > 0 ? py / height : 0;
  const lon = bounds.west + u * (bounds.east - bounds.west);
  const lat = bounds.north - v * (bounds.north - bounds.south);
  return [Number(lon.toFixed(6)), Number(lat.toFixed(6))];
}

export function formatPhysicalArea(areaSqm) {
  if (typeof areaSqm !== 'number' || !Number.isFinite(areaSqm)) return null;
  const mu = areaSqm / SQM_PER_MU;
  const sqmText = areaSqm >= 100
    ? Math.round(areaSqm).toLocaleString()
    : areaSqm.toFixed(1);
  const muText = mu >= 100 ? mu.toFixed(1) : mu.toFixed(2);
  if (areaSqm >= 10000) {
    return `${sqmText} ㎡（${muText} 亩 · ${(areaSqm / 10000).toFixed(2)} 公顷）`;
  }
  return `${sqmText} ㎡（${muText} 亩）`;
}

export function originalRegions(data, width, height, geoMeta = null) {
  const sx = width / data.width, sy = height / data.height;
  const bounds = geoMeta?.bounds || null;
  const hasGsd = Number(geoMeta?.gsdMetersX) > 0 && Number(geoMeta?.gsdMetersY) > 0;
  const pixelAreaFactor = sx * sy;

  return (data.regions || []).map((region, index) => {
    const xmin = region.xmin * sx, ymin = region.ymin * sy;
    const xmax = region.xmax * sx, ymax = region.ymax * sy;
    const center = [(xmin + xmax) / 2, (ymin + ymax) / 2];
    const polygon = Array.isArray(region.polygon) && region.polygon.length >= 3
      ? region.polygon.map(([px, py]) => [px * sx, py * sy])
      : [[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]];

    let areaSqm = null;
    let areaMu = null;
    if (hasGsd) {
      areaSqm = Number((region.pixels * pixelAreaFactor * geoMeta.gsdMetersX * geoMeta.gsdMetersY).toFixed(2));
      areaMu = Number((areaSqm / SQM_PER_MU).toFixed(4));
    }

    let centerGeo = null;
    let bboxGeo = null;
    let polygonGeo = null;
    if (bounds) {
      centerGeo = pixelToLonLat(center[0], center[1], width, height, bounds);
      const nw = pixelToLonLat(xmin, ymin, width, height, bounds);
      const se = pixelToLonLat(xmax, ymax, width, height, bounds);
      bboxGeo = [nw[0], se[1], se[0], nw[1]];
      const ring = polygon.map(([px, py]) => pixelToLonLat(px, py, width, height, bounds));
      if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
        ring.push([...ring[0]]);
      }
      polygonGeo = ring;
    }

    return {
      ...region,
      id: region.id || index + 1,
      xmin,
      ymin,
      xmax,
      ymax,
      width: xmax - xmin,
      height: ymax - ymin,
      center,
      polygon,
      areaSqm,
      areaMu,
      centerGeo,
      bboxGeo,
      polygonGeo,
    };
  });
}

export function buildGeoJsonFeatureCollection(regions, auditState = {}, meta = {}) {
  const statusLabels = {
    unverified: '待核验',
    confirmed: '已确认变化',
    false_positive: '疑似误报',
    uncertain: '待现场核查',
  };
  const features = regions
    .filter(r => Array.isArray(r.polygonGeo) && r.polygonGeo.length >= 4)
    .map(r => {
      const rec = auditState[r.id] || { status: 'unverified', note: '' };
      return {
        type: 'Feature',
        id: r.id,
        geometry: {
          type: 'Polygon',
          coordinates: [r.polygonGeo],
        },
        properties: {
          region_id: r.id,
          audit_status: rec.status,
          audit_label: statusLabels[rec.status] || '待核验',
          note: rec.note || '',
          center_lon: r.centerGeo?.[0] ?? null,
          center_lat: r.centerGeo?.[1] ?? null,
          area_sqm: r.areaSqm,
          area_mu: r.areaMu,
          pixel_area: r.pixels,
          bbox_px: [Math.round(r.xmin), Math.round(r.ymin), Math.round(r.xmax), Math.round(r.ymax)],
          model: meta.model || null,
          created_at: meta.createdAt || null,
        },
      };
    });

  return {
    type: 'FeatureCollection',
    name: 'terra_scope_change_regions',
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
    properties: {
      generator: 'Terra Scope · 星图观测',
      model: meta.model || null,
      createdAt: meta.createdAt || null,
      gsdMetersX: meta.gsdMetersX ?? null,
      gsdMetersY: meta.gsdMetersY ?? null,
    },
    features,
  };
}

export function colorMask(pixels) {
  for (let i = 0; i < pixels.length; i += 4) {
    const changed = pixels[i] > 127;
    pixels[i] = 255; pixels[i + 1] = 60; pixels[i + 2] = 40;
    pixels[i + 3] = changed ? 180 : 0;
  }
  return pixels;
}

export function csvCell(value) {
  const text = String(value ?? '');
  return '"' + (/^[=+@\-\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}
