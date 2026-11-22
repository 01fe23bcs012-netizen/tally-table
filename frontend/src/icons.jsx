import React from 'react';

// Small line icons (24px grid, drawn with currentColor)
const P = {
  new: 'M12 5v14M5 12h14',
  orders: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  kitchen: 'M3 10h18M5 10v8a2 2 0 002 2h10a2 2 0 002-2v-8M9 6c0-1.1 1.3-2 3-2s3 .9 3 2',
  desk: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6',
  approvals: 'M9 12l2 2 4-4M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z',
  storereports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  sales: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  leak: 'M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z',
  stock: 'M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10',
  audit: 'M7 3h7l5 5v13H7V3zM14 3v5h5M10 13h6M10 17h4',
  staff: 'M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21c1-4 4-6 8-6s7 2 8 6',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4l2-2zM10 20a2 2 0 004 0',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  dashboard: 'M4 13h6V4H4v9zM14 20h6v-9h-6v9zM4 20h6v-3H4v3zM14 4v3h6V4h-6z',
  menu: 'M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3V4zM5 17a3 3 0 013-3h11M9 8h6',
  tables: 'M4 9h16M6 9v9M18 9v9M8 5h8',
  fingerprint: 'M12 11v3a8 8 0 01-1.5 4.7M8.5 9.5A4 4 0 0116 11v1.5M7 18.5A11 11 0 008 12a4 4 0 01.4-1.8M17 16c-.2 1.5-.6 2.9-1.2 4.2M4.5 15.5A13 13 0 005 12a7 7 0 0111.8-5M20 12c0 1-.1 2-.3 3',
  supervision: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c1-4 4-6 8-6s7 2 8 6M19 3l2 2-2 2',
  camera: 'M3 8a2 2 0 012-2h2l2-2h6l2 2h2a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  face: 'M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 005 0',
  dayreport: 'M7 3h7l5 5v13H7V3zM14 3v5h5M10 12h6M10 16h6M10 8h1',
  phone: 'M8 2h8a2 2 0 012 2v16a2 2 0 01-2 2H8a2 2 0 01-2-2V4a2 2 0 012-2zM11 18h2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  cash: 'M3 7h18v10H3zM12 12m-2.5 0a2.5 2.5 0 105 0 2.5 2.5 0 10-5 0M6 10v4M18 10v4',
  todaymenu: 'M8 7h8a5 5 0 010 10H8A5 5 0 018 7zM16 12m-3 0a3 3 0 106 0 3 3 0 10-6 0',
};

export default function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || P.orders} />
    </svg>
  );
}
