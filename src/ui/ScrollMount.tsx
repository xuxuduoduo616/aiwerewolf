import React from 'react';
import { cx } from './focus';
import { Seal } from './Seal';
import './ui.css';

interface ScrollMountBase {
  caption?: React.ReactNode;
  /** Role seal shown beside the caption. */
  glyph?: string;
  /** Sets --scroll-width (any CSS length); defaults to the container width. */
  width?: string;
  className?: string;
}

/** A painting needs its alt text ("" only when a visible label names it)... */
interface PaintingMount extends ScrollMountBase {
  /** A 3:4 role portrait, e.g. /assets/roles/seer/portrait.webp. */
  src: string;
  alt: string;
  children?: never;
}

/** ...or the mount holds a written 3:4 sheet instead of a painting. */
interface SheetMount extends ScrollMountBase {
  src?: never;
  alt?: never;
  children: React.ReactNode;
}

export type ScrollMountProps = PaintingMount | SheetMount;

/**
 * A hanging-scroll mount (立轴). The painting is shown whole: 3:4, never
 * cropped or masked, so the moon at the top stays intact. 天头 and 地头 silk,
 * 隔水 trim with a thin line round the painting, two 惊燕 ribbons, a top
 * stick and a bottom roller.
 */
export const ScrollMount: React.FC<ScrollMountProps> = ({ src, alt, caption, glyph, width, className, children }) => (
  <figure className={cx('ui-scroll', className)} style={{ '--scroll-width': width } as React.CSSProperties}>
    <div className="ui-scroll__hang">
      <div className="ui-scroll__mount">
        <div className="ui-scroll__heaven" aria-hidden="true">
          <span className="ui-scroll__ribbon" />
          <span className="ui-scroll__ribbon" />
        </div>
        <div className="ui-scroll__surround">
          <div className="ui-scroll__frame">
            {src != null
              ? <img className="ui-scroll__image" src={src} alt={alt ?? ''} width={1440} height={1920} loading="lazy" decoding="async" />
              : <div className="ui-scroll__sheet">{children}</div>}
          </div>
        </div>
        <div className="ui-scroll__earth" aria-hidden="true" />
      </div>
      <div className="ui-scroll__roller" aria-hidden="true" />
    </div>
    {(caption != null || glyph) && (
      <figcaption className="ui-scroll__caption">
        {glyph && <Seal glyph={glyph} tone="paper" size="sm" />}
        {caption != null && <span>{caption}</span>}
      </figcaption>
    )}
  </figure>
);
