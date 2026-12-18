import Link from "next/link";
import { ArrowLeft, House, Search } from "lucide-react";
import { BrandLogo } from "@/components/common/brand-logo";
import styles from "./not-found.module.css";

export default function NotFound() {
  return <main className={styles.page}>
    <header className={styles.header}><Link href="/" aria-label="Porisrom home" className={styles.logo}><BrandLogo priority /></Link><Link href="/dashboard" className={styles.back}><ArrowLeft size={19} aria-hidden="true"/> Back to Dashboard</Link></header>
    <section className={styles.content}><svg className={styles.illustration} viewBox="0 0 460 340" fill="none" aria-hidden="true" focusable="false">
      <defs><linearGradient id="notfound-window" x1="65" y1="42" x2="260" y2="290" gradientUnits="userSpaceOnUse"><stop stopColor="#fdfcff"/><stop offset="1" stopColor="#ebe6ff"/></linearGradient><linearGradient id="notfound-bar" x1="76" y1="42" x2="285" y2="95" gradientUnits="userSpaceOnUse"><stop stopColor="#e3d9ff"/><stop offset="1" stopColor="#c5b5fb"/></linearGradient><linearGradient id="notfound-glass" x1="312" y1="185" x2="382" y2="280" gradientUnits="userSpaceOnUse"><stop stopColor="#bda9ff"/><stop offset="1" stopColor="#8062e9"/></linearGradient><filter id="notfound-shadow" x="0" y="0" width="460" height="340" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="12"/></filter></defs>
      <ellipse cx="209" cy="269" rx="148" ry="30" fill="#d7cbff" opacity=".38" filter="url(#notfound-shadow)"/><path d="M63 241c-27 33-10 54 44 54h234c35 0 47-18 19-42-38-33-92-46-160-45-58 1-107 12-137 33Z" fill="#ece7fc"/>
      <g transform="rotate(-7 215 166)"><rect x="72" y="46" width="250" height="205" rx="26" fill="#bba9fa"/><rect x="78" y="42" width="250" height="205" rx="26" fill="url(#notfound-window)" stroke="#d7ccff" strokeWidth="2"/><path d="M78 68c0-14.4 11.6-26 26-26h198c14.4 0 26 11.6 26 26v17H78V68Z" fill="url(#notfound-bar)"/><path d="M78 85h250" stroke="#c1aff8"/><circle cx="107" cy="64" r="6" fill="#5a36e6"/><circle cx="128" cy="64" r="6" fill="#6443e9"/><circle cx="149" cy="64" r="6" fill="#8063ed"/><text x="203" y="181" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="88" fontWeight="800" letterSpacing="-5" fill="#39278f">404</text></g>
      <g><circle cx="329" cy="225" r="35" fill="#a48bf7" stroke="#8265e5" strokeWidth="2"/><circle cx="329" cy="225" r="25" fill="#f5f2ff" stroke="#d9d0ff" strokeWidth="3"/><path d="m354 251 22 22" stroke="#7654de" strokeWidth="15" strokeLinecap="round"/><path d="m357 251 20 20" stroke="url(#notfound-glass)" strokeWidth="9" strokeLinecap="round"/></g><path d="m340 40 7-16m7 25 16-11m-12 23 18-1" stroke="#5d35dd" strokeWidth="5" strokeLinecap="round"/>
    </svg><h1>This page could not be found.</h1><p>The page you’re looking for doesn’t exist, has been moved,<br className={styles.desktopBreak}/> or is currently unavailable.</p><div className={styles.actions}><Link href="/dashboard" className={styles.primary}><House size={20} aria-hidden="true"/>Go to Dashboard</Link><Link href="/freelancers" className={styles.secondary}><Search size={20} aria-hidden="true"/>Find Freelancers</Link></div></section>
    <div className={styles.waveLeft} aria-hidden="true"/><div className={styles.waveRight} aria-hidden="true"/>
  </main>;
}
