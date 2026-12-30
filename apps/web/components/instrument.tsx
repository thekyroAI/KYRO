/** The dial. It is a picture and measures nothing, so screen readers skip it. */
export function Instrument() {
  return (
    <svg className="instrument" viewBox="0 0 866 866" aria-hidden="true">
      <defs>
        <linearGradient id="face" x1=".1" y1=".9" x2=".6" y2="0"><stop offset="0" stopColor="#f3f8e2" /><stop offset=".5" stopColor="#fbfcf7" /><stop offset="1" stopColor="#fff" /></linearGradient>
        <linearGradient id="scale" x1="0" y1=".7" x2=".7" y2="0"><stop offset="0" stopColor="#edf4d8" /><stop offset="1" stopColor="#f5f7ef" /></linearGradient>
        <linearGradient id="glass" x1=".2" y1="0" x2=".7" y2=".8"><stop offset="0" stopColor="#e2ebcd" /><stop offset="1" stopColor="#f1f5e6" /></linearGradient>
      </defs>
      <circle cx="433" cy="433" r="432" fill="url(#face)" stroke="#dde1d3" />
      <circle cx="433" cy="433" r="404" fill="none" stroke="#dde1d3" />
      <circle cx="433" cy="433" r="362" fill="none" stroke="url(#scale)" strokeWidth="34" />
      {/* A dash is one mark: 540 fine ones, and 36 long ones. */}
      <circle cx="433" cy="433" r="364" fill="none" stroke="#3b4a3a" strokeOpacity=".4" strokeWidth="18" pathLength="540" strokeDasharray=".16 .84" />
      <circle cx="433" cy="433" r="362" fill="none" stroke="#1d2a1f" strokeWidth="32" pathLength="36" strokeDasharray=".016 .984" strokeDashoffset=".008" />
      <circle cx="433" cy="433" r="337" fill="#fdfdfa" stroke="#d3d8c6" />
      <circle cx="433" cy="433" r="316" fill="url(#glass)" />
      <circle cx="433" cy="433" r="277" fill="none" stroke="#fff" strokeOpacity=".8" />
    </svg>
  );
}
