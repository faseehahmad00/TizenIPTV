/** A picture that hides itself when it is missing or broken, so the panel behind it shows */
export function Poster({ src, className }) {
  if (!src) return null;
  return (
    <img
      className={className}
      src={src}
      alt=""
      onLoad={(e) => {
        e.currentTarget.style.visibility = '';
      }}
      onError={(e) => {
        e.currentTarget.style.visibility = 'hidden';
      }}
    />
  );
}

export function PosterCard({
  title,
  subtitle,
  image,
  onClick,
  onFocus,
  className = '',
  channel = false,
}) {
  return (
    <button
      type="button"
      className={`poster-card focusable ${channel ? 'channel-card' : ''} ${className}`}
      data-focusable="true"
      onClick={onClick}
      onFocus={onFocus}
    >
      <div className="thumb-wrap">
        <Poster className="thumb" src={image} />
        <div className="title-bar" title={title}>
          <div className="title-text">{title}</div>
        </div>
      </div>
      {subtitle ? (
        <div className="meta">
          <div className="sub">{subtitle}</div>
        </div>
      ) : null}
    </button>
  );
}
