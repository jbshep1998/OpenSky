/* MMM-OpenSky-Home node helper: the photo card.
 * - PHOTO_INIT {provider, folder, usb, url} → sets up the photo source (folder/USB by default, Immich or Dropbox)
 * - PHOTO_NEXT → PHOTO {photos: [{id, date, place, portrait}]} | PHOTO_ERROR {message}
 * - GET /opensky-photo/<id> → the image (ids are opaque; file paths and Immich keys never reach the screen)
 */
const NodeHelper = require("node_helper");
const path = require("path");
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { createPhotoSource } = lib("photos.js");
const { secret } = lib("secrets.js");

module.exports = NodeHelper.create({
  start() {
    this.source = null;
    this.expressApp.get("/opensky-photo/:id", async (req, res) => {
      if (!this.source || !/^[A-Za-z0-9-]{8,64}$/.test(req.params.id)) return res.sendStatus(404);
      try {
        const img = await this.source.image(req.params.id);
        if (!img) return res.sendStatus(404);
        res.set("Content-Type", img.type);
        res.set("Cache-Control", "max-age=3600");
        res.send(img.body);
      } catch (e) {
        res.sendStatus(504);
      }
    });
  },

  async socketNotificationReceived(n, p) {
    if (n === "PHOTO_INIT") {
      this.settings = p || {};
      this.source = createPhotoSource(this.settings, secret);
    } else if (n === "PHOTO_NEXT") {
      if (!this.source) return this.sendSocketNotification("PHOTO_ERROR", { message: "Photos aren't set up" });
      try {
        this.sendSocketNotification("PHOTO", await this.source.next());
      } catch (e) {
        const provider = this.settings.provider || "folder";
        const folder = provider === "folder" ? (this.settings.folder || "~/Pictures") : null;
        const message = /no photos/.test(e.message) && provider === "dropbox"
          ? "Add photos in Dropbox\nPut them in the Photos folder inside your app's folder"
          : /no photos/.test(e.message) && folder
          ? `Add photos from your phone\nSettings → Set up from your phone → Photos\nor put them in ${folder} on the Pi${this.settings.usb !== false ? ", or a folder named OpenSky on a USB stick" : ""}`
          : e.message;
        this.sendSocketNotification("PHOTO_ERROR", { message });
      }
    }
  }
});
