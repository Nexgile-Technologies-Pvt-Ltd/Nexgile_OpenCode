/** Width and height of a picture, so that a page does not jump while it loads. */
export const makePictures = (read) => ({
  async sizeOf(address) {
    const bytes = await read(address)
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  },
})
