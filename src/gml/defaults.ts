import type { GmlProject, GmlShader } from '../types/gml'
import type { TimelineProject } from '../types/timeline'

export function defaultGml(): GmlProject {
  return {
    version: 1,
    room: 'rAvoidance',
    durationSec: 90,
    objects: [
      {
        name: 'objPattern',
        events: {
          Create_0: `// 한 번 실행할 초기 설정
t = 0;
spin = 0;
bullet_count = 12;
bullet_speed = 2.6;
interval = 16;

scrMakeCircle(x, y, layer, 0, bullet_count, bullet_speed, objPetal);

// 시작 화면에서도 발사 방향이 보이도록 펼칩니다.
with (objPetal) {
    if (x == other.x && y == other.y) {
        x += lengthdir_x(72, direction);
        y += lengthdir_y(72, direction);
    }
}`,
          Step_0: `// 1초에 50번 실행
t += 1;

if (t mod interval == 0) {
    spin += 13;
    scrMakeCircle(
        x, y, layer, spin,
        bullet_count, bullet_speed, objPetal
    );
}

if (t mod 200 == 0) {
    scrMakeShapes(
        x, y, layer, spin, 5, 6, 1.8, objCherry
    );
}`,
          Draw_0: `var pulse = 2 * sin(studio_frame * 0.12);
draw_set_colour(make_colour_rgb(130, 231, 219));
draw_circle(x, y, 15 + pulse, true);
draw_circle(x, y, 6, false);
draw_set_colour(c_white);`,
        },
      },
      {
        name: 'objPetal', parent: 'objCherry', sprite: 'sprCherry',
        events: {
          Create_0: 'age = 0;',
          Step_0: `age++;
if (age < 36) direction += 0.55;`,
        },
      },
    ],
    scripts: [],
    shaders: [],
    instances: [{ room: 'rAvoidance', layer: 'World', object: 'objPattern', x: 400, y: 184 }],
  }
}

export type GmlTemplate = 'blank' | 'example'

export function createGmlProject(title = 'First Light', template: GmlTemplate = 'example'): TimelineProject {
  const gml = defaultGml()
  if (template === 'blank') {
    gml.objects = [{ name:'objPattern', events:{ Create_0:'', Step_0:'' } }]
  }
  return {
    version: 1, mode: 'gml', gml, title,
    width: 800, height: 608, fps: 50, bpm: 140,
    markers: [{ id: 'm01', name: '시작', timeSec: 0, events: [] }],
  }
}

export function newShader(name: string): GmlShader {
  return {
    name,
    vertex: `attribute vec3 in_Position;
attribute vec4 in_Colour;
attribute vec2 in_TextureCoord;
varying vec2 v_vTexcoord;
varying vec4 v_vColour;

void main() {
    gl_Position = gm_Matrices[MATRIX_WORLD_VIEW_PROJECTION] * vec4(in_Position, 1.0);
    v_vTexcoord = in_TextureCoord;
    v_vColour = in_Colour;
}`,
    fragment: `varying vec2 v_vTexcoord;
varying vec4 v_vColour;
uniform float u_time;

void main() {
    vec4 col = v_vColour * texture2D(gm_BaseTexture, v_vTexcoord);
    col.rgb = mix(col.rgb, col.gbr, 0.5 + 0.5 * sin(u_time));
    gl_FragColor = col;
}`,
  }
}
