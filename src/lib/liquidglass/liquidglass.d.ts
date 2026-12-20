import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'lg-button': DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          type?: 'button' | 'submit' | 'reset';
          disabled?: boolean;
          href?: string;
          target?: string;
          tone?: 'tinted' | 'light';
          radius?: string | number;
          refraction?: string | number;
          bezel?: string | number;
          curvature?: string | number;
          chroma?: string | number;
          blur?: string | number;
          specular?: string | number;
          backdrop?: string;
        },
        HTMLElement
      >;
      'lg-panel': DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          tone?: 'tinted' | 'light';
          radius?: string | number;
          refraction?: string | number;
          bezel?: string | number;
          curvature?: string | number;
          chroma?: string | number;
          blur?: string | number;
          specular?: string | number;
          backdrop?: string;
        },
        HTMLElement
      >;
      'lg-navbar': DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          tone?: 'tinted' | 'light';
          radius?: string | number;
          refraction?: string | number;
          bezel?: string | number;
          curvature?: string | number;
          chroma?: string | number;
          blur?: string | number;
          specular?: string | number;
          backdrop?: string;
        },
        HTMLElement
      >;
      'lg-lens': DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          width?: string | number;
          height?: string | number;
          size?: string | number;
          x?: string | number;
          y?: string | number;
          radius?: string | number;
          refraction?: string | number;
          bezel?: string | number;
          curvature?: string | number;
          chroma?: string | number;
          blur?: string | number;
          specular?: string | number;
        },
        HTMLElement
      >;
    }
  }
}
