# Next.js Project

This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Getting Started

### Step 1: Clone the Repository

First, clone this repository to your local machine:

```bash
# Clone the repository
git clone https://github.com/jitendersachdevagit/ResumeRewriting-FrontEnd.git

# Navigate to the project directory
cd ResumeRewriting-FrontEnd
```

Alternatively, you can download the repository as a ZIP file:
1. Click the green "Code" button on the GitHub repository page
2. Select "Download ZIP"
3. Extract the ZIP file to your desired location

## Prerequisites

This project requires Node.js version 22 or higher.
PDF custom-template transformation also requires Python 3.10 or higher and the
Python dependencies in `requirements.txt`.

### Installing Node.js

If you don't have Node.js installed or need to upgrade to version 22:

#### Option 1: Download from Official Website
1. Visit [nodejs.org](https://nodejs.org/en/download)
2. Download the LTS version (which should be v22 or higher)
3. Run the installer and follow the installation prompts
4. Verify installation by running `node --version` in your terminal

## Installation

### Step 2: Install Dependencies

Install the project dependencies:

```bash
npm install
```

Install the Python dependency used to convert uploaded PDF templates to DOCX
before the existing custom-template analysis and rendering pipeline:

```bash
python -m pip install -r requirements.txt
```

The conversion adapter uses `python` on Windows and `python3` on other
platforms. Set `PDF_TO_DOCX_PYTHON` if the Python executable with `pdf2docx`
installed is not the default one.

### Initial Default Resume Template

The initial DOCX is read from `assets/default-template/Resume_Template.docx`.
Set `INITIAL_DEFAULT_TEMPLATE_FILENAME` to configure another DOCX filename in
that same directory. Keep the asset outside `public`; it is read only by the
server during custom-template initialization. On startup, the application
registers the seed once and makes it the default only when no valid default is
already configured. If the deployment filesystem is read-only, initialization
is logged but does not prevent other API routes, such as login, from serving.
Custom-template storage still requires a writable filesystem. 

### Troubleshooting Installation Issues

If you encounter dependency resolution errors during installation, try these alternatives:

```bash
# If npm install fails, try with legacy peer deps
npm install --legacy-peer-deps

# If still having issues, use force flag
npm install --force

# Alternative: Clear cache and reinstall
rm -rf node_modules package-lock.json
npm cache clean --force
npm install --legacy-peer-deps
```

## Environment Variables

### Step 3: Set up Environment Variables

Create a `.env` file in the root directory with the following variables:

```env
GOOGLE_API_KEY="your_google_api_key_here"
EMAIL=your_email@example.com
PASSWORD=your_password
JWT_SECRET=your_jwt_secret_here
```

### Getting Your Google API Key

1. Go to [Google AI Studio](https://aistudio.google.com/apikey)
2. Sign in with your Google account
3. Create a new API key
4. Copy the generated API key and paste it in your `.env` file

**Note**: Keep your API keys secure and never commit them to version control. The `.env` file should be added to your `.gitignore` file.

## Running the Application

### Step 4: Start the Development Server

Run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.
