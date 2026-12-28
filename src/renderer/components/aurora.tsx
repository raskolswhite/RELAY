import { Color, Mesh, Program, Renderer, Triangle } from 'ogl'
import { useEffect, useRef, type CSSProperties } from 'react'
import './aurora.css'

type AuroraProps = {
  colorStops?: readonly [string, string, string]
  amplitude?: number
  blend?: number
  lightMode?: boolean
  speed?: number
  className?: string
  style?: CSSProperties
}

type ColorTriplet = [number, number, number]

const DEFAULT_COLOR_STOPS = ['#5B88B2', '#FBF9E4', '#122C4F'] as const

function toColorTriplets(stops: readonly string[]): ColorTriplet[] {
  return stops.map((hex) => {
    const color = new Color(hex)
    return [color.r, color.g, color.b]
  })
}

const VERT = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const FRAG = `#version 300 es
precision highp float;

uniform float uTime;
uniform float uAmplitude;
uniform vec3 uColorStops[3];
uniform vec2 uResolution;
uniform float uBlend;
uniform float uLightMode;

out vec4 fragColor;

vec3 permute(vec3 x) {
  return mod(((x * 34.0) + 1.0) * x, 289.0);
}

float snoise(vec2 v){
  const vec4 C = vec4(
      0.211324865405187, 0.366025403784439,
      -0.577350269189626, 0.024390243902439
  );
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);

  vec3 p = permute(
      permute(i.y + vec3(0.0, i1.y, 1.0))
    + i.x + vec3(0.0, i1.x, 1.0)
  );

  vec3 m = max(
      0.5 - vec3(
          dot(x0, x0),
          dot(x12.xy, x12.xy),
          dot(x12.zw, x12.zw)
      ), 
      0.0
  );
  m = m * m;
  m = m * m;

  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);

  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

struct ColorStop {
  vec3 color;
  float position;
};

#define COLOR_RAMP(colors, factor, finalColor) {              \
  int index = 0;                                            \
  for (int i = 0; i < 2; i++) {                               \
     ColorStop currentColor = colors[i];                    \
     bool isInBetween = currentColor.position <= factor;    \
     index = int(mix(float(index), float(i), float(isInBetween))); \
  }                                                         \
  ColorStop currentColor = colors[index];                   \
  ColorStop nextColor = colors[index + 1];                  \
  float range = nextColor.position - currentColor.position; \
  float lerpFactor = (factor - currentColor.position) / range; \
  finalColor = mix(currentColor.color, nextColor.color, lerpFactor); \
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  
  ColorStop colors[3];
  colors[0] = ColorStop(uColorStops[0], 0.0);
  colors[1] = ColorStop(uColorStops[1], 0.5);
  colors[2] = ColorStop(uColorStops[2], 1.0);
  
  vec3 rampColor;
  COLOR_RAMP(colors, uv.x, rampColor);
  
  float height = snoise(vec2(uv.x * 2.0 + uTime * 0.1, uTime * 0.25)) * 0.5 * uAmplitude;
  height = exp(height);
  height = (uv.y * 2.0 - height + 0.2);
  float intensity = 0.6 * height;
  
  float midPoint = 0.20;
  float auroraAlpha = smoothstep(midPoint - uBlend * 0.5, midPoint + uBlend * 0.5, intensity);
  
  vec3 auroraColor = intensity * rampColor;
  
  if (uLightMode > 0.5) {
    float energy = clamp(max(intensity, 0.0), 0.0, 1.0);
    float coverage = clamp(auroraAlpha * (0.55 + 0.45 * energy), 0.0, 0.86);
    vec3 chroma = pow(clamp(rampColor, 0.0, 1.0), vec3(1.2));
    float chromaPeak = max(chroma.r, max(chroma.g, chroma.b));
    chroma /= max(chromaPeak, 0.0001);
    fragColor = vec4(mix(vec3(1.0), chroma, min(coverage * 1.08, 0.94)), 1.0);
  } else {
    fragColor = vec4(auroraColor * auroraAlpha, auroraAlpha);
  }
}
`;

export default function Aurora({
  colorStops = DEFAULT_COLOR_STOPS,
  amplitude = 0.55,
  blend = 0.78,
  lightMode = false,
  speed = 0.16,
  className,
  style
}: AuroraProps): JSX.Element {
  const propsRef = useRef({ colorStops, amplitude, blend, lightMode, speed })
  propsRef.current = { colorStops, amplitude, blend, lightMode, speed }

  const containerRef = useRef<HTMLDivElement>(null)
  const drawStaticRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let renderer: Renderer
    try {
      renderer = new Renderer({
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        dpr: 1,
        powerPreference: 'low-power'
      })
    } catch {
      return
    }

    const gl = renderer.gl
    gl.clearColor(0, 0, 0, 0)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.canvas.style.backgroundColor = 'transparent'

    const geometry = new Triangle(gl)
    if (geometry.attributes.uv) delete geometry.attributes.uv

    const initial = propsRef.current
    let activeStops = initial.colorStops
    const program = new Program(gl, {
      vertex: VERT,
      fragment: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uAmplitude: { value: initial.amplitude },
        uColorStops: { value: toColorTriplets(activeStops) },
        uResolution: { value: [container.offsetWidth, container.offsetHeight] },
        uBlend: { value: initial.blend },
        uLightMode: { value: initial.lightMode ? 1 : 0 }
      }
    })
    const mesh = new Mesh(gl, { geometry, program })
    container.appendChild(gl.canvas)

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frameId = 0
    let lastFrameTime = 0
    let disposed = false

    const draw = (timestamp: number, animated: boolean): void => {
      const current = propsRef.current
      if (current.colorStops !== activeStops) {
        activeStops = current.colorStops
        program.uniforms.uColorStops.value = toColorTriplets(activeStops)
      }

      program.uniforms.uTime.value = animated ? timestamp * current.speed * 0.001 : 0
      program.uniforms.uAmplitude.value = current.amplitude
      program.uniforms.uBlend.value = current.blend
      program.uniforms.uLightMode.value = current.lightMode ? 1 : 0
      renderer.render({ scene: mesh })
    }
    drawStaticRef.current = () => draw(0, false)

    const animate = (timestamp: number): void => {
      frameId = 0
      if (disposed || document.hidden || motionPreference.matches) return
      if (timestamp - lastFrameTime >= 1000 / 30) {
        draw(timestamp, true)
        lastFrameTime = timestamp
      }
      frameId = window.requestAnimationFrame(animate)
    }

    const startOrDrawStatic = (): void => {
      if (disposed || document.hidden) return
      if (motionPreference.matches) {
        if (frameId) window.cancelAnimationFrame(frameId)
        frameId = 0
        draw(0, false)
      } else if (!frameId) {
        frameId = window.requestAnimationFrame(animate)
      }
    }

    const resize = (): void => {
      const width = container.offsetWidth
      const height = container.offsetHeight
      if (!width || !height) return

      renderer.setSize(width, height)
      program.uniforms.uResolution.value = [width, height]
      if (motionPreference.matches || document.hidden) draw(0, false)
    }

    const handleMotionPreference = (): void => {
      if (motionPreference.matches) {
        if (frameId) window.cancelAnimationFrame(frameId)
        frameId = 0
        draw(0, false)
      } else {
        startOrDrawStatic()
      }
    }

    const handleVisibility = (): void => {
      if (document.hidden) {
        if (frameId) window.cancelAnimationFrame(frameId)
        frameId = 0
      } else {
        startOrDrawStatic()
      }
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', handleVisibility)
    motionPreference.addEventListener('change', handleMotionPreference)
    resize()
    startOrDrawStatic()

    return () => {
      disposed = true
      if (frameId) window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', handleVisibility)
      motionPreference.removeEventListener('change', handleMotionPreference)
      drawStaticRef.current = () => undefined
      if (gl.canvas.parentNode === container) container.removeChild(gl.canvas)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }, [])

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
      drawStaticRef.current()
    }
  }, [amplitude, blend, colorStops, lightMode, speed])

  return <div ref={containerRef} className={`aurora-container ${className ?? ''}`} style={style} aria-hidden="true" />
}
