/** Une photo de Wikimedia Commons et ce qu'il faut pour la créditer. */
export type WikiPhoto = {
  /** Miniature de 640 px de large. */
  url: string
  author: string
  /** Licence courte : « CC BY-SA 4.0 »… */
  license: string
  /** Page de la photo sur Wikimedia Commons (auteur et licence complets). */
  page: string
}

/**
 * Ta photo du concert : réduite à 900 px de côté maximum et compressée en JPEG,
 * pour qu'une collection entière tienne dans le téléphone (~150 Ko par photo).
 */
export async function shrinkPhoto(file: File, max = 900): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.82)
}
