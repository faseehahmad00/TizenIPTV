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
        <img
          className="thumb"
          src={image || ''}
          alt=""
          onError={(e) => {
            e.currentTarget.style.opacity = '0.25';
          }}
        />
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
