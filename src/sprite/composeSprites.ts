export interface SpriteImage {
  id: number
  name: string
  url: string
  image: HTMLImageElement
  width: number
  height: number
}

export function spriteDimensions(images: SpriteImage[]) {
  return {
    width: images.reduce((sum, image) => sum + image.width, 0),
    height: images.reduce((max, image) => Math.max(max, image.height), 0),
  }
}

export function spriteSheetFilename(fileName: string, imageCount: number): string {
  const safeName = [...fileName.trim()].map(character => {
    const code = character.charCodeAt(0)
    return '<>:"/\\|?*'.includes(character) || code < 32 ? '_' : character
  }).join('')
  if (!safeName) throw new Error('파일 이름을 입력해 주세요.')
  return `${safeName}_strip${imageCount}.png`
}

export async function composeSprites(images: SpriteImage[]): Promise<Blob> {
  if (!images.length) throw new Error('먼저 이미지를 추가해 주세요.')
  const { width, height } = spriteDimensions(images)
  if (width > 16384 || height > 16384 || width * height > 64_000_000) {
    throw new Error('결과 이미지가 너무 큽니다. 최대 크기는 16,384px 및 6,400만 픽셀입니다.')
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('이미지 합성용 캔버스를 만들 수 없습니다.')
  let x = 0
  for (const sprite of images) {
    context.drawImage(sprite.image, x, 0)
    x += sprite.width
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('PNG를 생성할 수 없습니다. 이미지 크기 또는 브라우저 설정을 확인해 주세요.'))
    }, 'image/png')
  })
}
