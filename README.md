# PDF Sentence Navigator

Chrome Browser Extension (Manifest V3), რომელიც PDF დოკუმენტებში საშუალებას გაძლევთ წინადადებებს შორის გადაადგილდეთ კლავიატურით.

## ფუნქციონალი

- **Tab** — გადასვლა მომდევნო წინადადებაზე
- **Shift + Tab** — დაბრუნება წინა წინადადებაზე
- აქტიური წინადადება ვიზუალურად ხაზგასმულია PDF-ში
- ყველა დამუშავება ხდება **ლოკალურად** ბრაუზერში — ტექსტი არ გადაეცემა გარე სერვერს

## როგორ მუშაობს

Chrome-ის ჩაშენებულ PDF viewer-ში extension-ის content script ვერ იმუშავებს, ამიტომ extension იყენებს [PDF.js](https://mozilla.github.io/pdf.js/)-ს და PDF ბმულებს ავტომატურად გადაამისამართებს საკუთარ viewer-ში.

## ინსტალაცია Chrome-ში

1. ჩამოტვირთეთ ან კლონი გაუკეთეთ რეპოზიტორი:
   ```bash
   git clone https://github.com/YOUR_USERNAME/pdf-sentence-navigator.git
   cd pdf-sentence-navigator
   ```

2. (სურვილისამებრ) განაახლეთ PDF.js ბიბლიოთეკა:
   ```bash
   npm install
   npm run setup
   ```

3. გახსენით Chrome-ში `chrome://extensions`

4. ჩართეთ **Developer mode** (ზედა მარჯვენა კუთხე)

5. დააჭირეთ **Load unpacked** და აირჩიეთ პროექტის საქაღალდე

6. **ლოკალური PDF ფაილებისთვის:** extension-ის დეტალებში ჩართეთ **Allow access to file URLs**

## ფუნქციონალის შემოწმება

1. გახსენით ნებისმიერი PDF ბმული Chrome-ში, მაგალითად:
   - ონლაინ PDF (https://...)
   - ან ლოკალური ფაილი (`file:///.../document.pdf`)

2. გვერდი ავტომატურად გადაიტვირთება extension-ის viewer-ში

3. დააჭირეთ **Tab** : უნდა გადახვიდეთ მომდევნო წინადადებაზე და ის ხაზგასმით გამოჩნდეს

4. დააჭირეთ **Shift + Tab** : უნდა დაბრუნდეთ წინა წინადადებაზე

5. ზედა ზოლში ჩანს მიმდინარე წინადადების ნომერი (მაგ. `წინადადება 3 / 42`)

## პროექტის სტრუქტურა

```
├── manifest.json       # Manifest V3 კონფიგურაცია
├── background.js       # PDF URL-ების გადამისამართება
├── viewer.html         # PDF viewer გვერდი
├── viewer.js           # წინადადებების ნავიგაცია და ხაზგასმა
├── viewer.css          # სტილები
├── lib/                # PDF.js (ლოკალური)
├── icons/              # extension-ის ხატულები
└── scripts/            # დამხმარე სკრიპტები
```

## ტექნიკური დეტალები

- **Manifest V3**
- **JavaScript** (ES modules)
- **declarativeNetRequest** : PDF ბმულების გადამისამართება
- **PDF.js** : PDF-ის რენდერი და ტექსტის ამოღება
- **Intl.Segmenter** : წინადადებების გამოყოფა (ქართული და სხვა ენების მხარდაჭერით)

## ლიცენზია

MIT
