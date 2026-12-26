// 線條圖示（stroke = currentColor）
const P = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
export const IconBuilding = () => (<svg {...P}><path d="M4 21V5l7-2v18M11 21h9V9l-9-2" /><path d="M7 8h1M7 12h1M7 16h1M14 12h2M14 16h2" /></svg>)
export const IconUnits = () => (<svg {...P}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 10v10" /></svg>)
export const IconLife = () => (<svg {...P}><circle cx="12" cy="11" r="7.5" /><circle cx="12" cy="11" r="2" /><path d="M12 18.5V22" /></svg>)
export const IconTransit = () => (<svg {...P}><rect x="5" y="3" width="14" height="14" rx="3" /><path d="M5 11h14M8 21l1.5-4M16 21l-1.5-4" /><circle cx="9" cy="14" r=".6" /><circle cx="15" cy="14" r=".6" /></svg>)
export const IconSun = () => (<svg {...P}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>)
export const IconChat = () => (<svg {...P}><path d="M4 5h16v11H9l-5 4V5Z" /><path d="M8 10h8M8 13h5" /></svg>)
export const IconClose = () => (<svg {...P} width={18} height={18}><path d="M6 6l12 12M18 6 6 18" /></svg>)
export const IconPlay = () => (<svg {...P} width={18} height={18}><path d="M7 5v14l11-7L7 5Z" fill="currentColor" /></svg>)
export const IconPause = () => (<svg {...P} width={18} height={18}><path d="M8 5v14M16 5v14" strokeWidth={2.4} /></svg>)
export const IconWalk = () => (<svg {...P} width={16} height={16}><circle cx="13" cy="4" r="1.6" /><path d="M10 21l2-6-2-3 1-5 3 3h3M8 12l2-5" /></svg>)
export const IconSend = () => (<svg {...P} width={18} height={18}><path d="M4 12 20 4l-6 16-3-7-7-1Z" /></svg>)
