declare module '*/liquidglass/liquid-glass.js' {
  export interface CreateGlassOptions {
    mode?: 'content' | 'backdrop';
    fit?: boolean;
    clip?: boolean;
    fallback?: string;
    sync?: boolean;
    hidden?: boolean;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    radius?: number;
    refraction?: number;
    bezel?: number;
    curvature?: number;
    ior?: number;
    invert?: boolean;
    chroma?: number;
    blur?: number;
    specular?: number;
    specularWidth?: number;
    lightAngle?: number;
    mapScale?: number;
  }

  export interface GlassInstance {
    update(opts?: Partial<CreateGlassOptions>): void;
    destroy(): void;
  }

  export interface SpringInstance {
    set(target: number, opts?: { immediate?: boolean }): void;
    stop(): void;
  }

  export interface CreateSpringOptions {
    stiffness?: number;
    damping?: number;
    mass?: number;
  }

  export function createGlass(target: HTMLElement, options?: CreateGlassOptions): GlassInstance;
  export function createSpring(
    initial: number,
    onUpdate: (value: number, velocity: number) => void,
    options?: CreateSpringOptions
  ): SpringInstance;
}

declare module '*/liquidglass/components.js';
