import {
  Document,
  Paragraph,
  Packer,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  ShadingType,
  Header,
  ImageRun,
  TextWrappingType,
  TextWrappingSide,
} from "docx";
import axios from "axios";

const downloadImage = async (url) => {
  try {
    const response = await axios.get(url, { responseType: "arraybuffer" });
    return Buffer.from(response.data, "binary");
  } catch (error) {
    console.error("Error downloading image:", error);
    throw new Error(`Failed to download image from ${url}: ${error.message}`);
  }
};

// Helper function to safely get skills as string
const getSkillsAsString = (skills) => {
  if (!skills) return "";
  if (Array.isArray(skills)) return skills.join(", ");
  if (typeof skills === "string") return skills;
  return String(skills);
};

// Helper function to safely get array
const safeArray = (arr) => {
  return Array.isArray(arr) ? arr : [];
};

// Helper function to safely get string
const safeString = (str) => {
  return str ? String(str) : "";
};

export const generateDocx = async (extractedData) => {
  try {
    // Validate input
    if (!extractedData || typeof extractedData !== "object") {
      throw new Error("Invalid extractedData: must be a non-null object");
    }

    const imageUrl = "https://cms.arambh.co/arimages/vlink-header.png";
    let imageBuffer;
    
    try {
      imageBuffer = await downloadImage(imageUrl);
    } catch (imageError) {
      console.warn("Failed to download image, proceeding without it:", imageError.message);
      imageBuffer = null;
    }

    // Create header children array
    const headerChildren = [];
    
    // Add name if available
    if (extractedData?.name) {
      headerChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new TextRun({
              text: safeString(extractedData.name).toUpperCase(),
              bold: true,
              size: 22,
              font: "Carlito",
              color: "808080",
            }),
          ],
        })
      );
    }

    // Add image if available
    if (imageBuffer) {
      headerChildren.push(
        new Paragraph({
          children: [
            new ImageRun({
              data: imageBuffer,
              transformation: {
                width: 100,
                height: 100,
              },
              floating: {
                horizontalPosition: {
                  relative: "page",
                  align: "right",
                },
                verticalPosition: {
                  relative: "page",
                  offset: 0,
                },
                wrap: {
                  type: TextWrappingType.SQUARE,
                  side: TextWrappingSide.RIGHT,
                },
              },
            }),
          ],
        })
      );
    }

    const doc = new Document({
      sections: [
        {
          headers: headerChildren.length > 0 ? {
            default: new Header({
              children: headerChildren,
            }),
          } : undefined,
          properties: {},
          children: [
            // PROFESSIONAL SUMMARY with border
            safeArray(extractedData?.professionalSummary).length > 0
              ? new Paragraph({
                  spacing: {
                    before: 100,
                    after: 100,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "PROFESSIONAL SUMMARY",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            ...safeArray(extractedData?.professionalSummary).map(
              (summary) =>
                new Paragraph({
                  bullet: {
                    level: 0,
                  },
                  spacing: {
                    before: 100,
                    after: 100,
                  },
                  children: [
                    new TextRun({
                      text: safeString(summary),
                      size: 22,
                      font: "Calibri",
                    }),
                  ],
                })
            ),
            new Paragraph({
              spacing: {
                before: 300,
              },
            }),
            // TECHNICAL SKILLS with border
            extractedData?.technicalSkills && Object.keys(extractedData.technicalSkills).length > 0
              ? new Paragraph({
                  spacing: {
                    after: 200,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "TECHNICAL SKILLS",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            // Technical Skills Table
            extractedData?.technicalSkills && Object.keys(extractedData.technicalSkills).length > 0
              ? new Table({
                  rows: Object.keys(extractedData.technicalSkills).map(
                    (skillCategory) =>
                      new TableRow({
                        children: [
                          new TableCell({
                            shading: {
                              type: ShadingType.CLEAR,
                              color: "ffffff",
                              fill: "d3ddde",
                            },
                            children: [
                              new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                  new TextRun({
                                    text: safeString(skillCategory),
                                    size: 22,
                                    font: "Calibri",
                                  }),
                                ],
                              }),
                            ],
                            verticalAlign: "center",
                          }),
                          new TableCell({
                            children: [
                              new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                  new TextRun({
                                    text: getSkillsAsString(extractedData.technicalSkills[skillCategory]),
                                    size: 22,
                                    font: "Calibri",
                                  }),
                                ],
                              }),
                            ],
                            verticalAlign: "center",
                          }),
                        ],
                      })
                  ),
                  width: {
                    size: 100,
                    type: WidthType.PERCENTAGE,
                  },
                })
              : null,
            new Paragraph({
              spacing: {
                before: 300,
              },
            }),
            // WORK EXPERIENCE with border
            safeArray(extractedData?.workExperience).length > 0
              ? new Paragraph({
                  spacing: {
                    after: 200,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "WORK EXPERIENCE",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            ...safeArray(extractedData?.workExperience).flatMap((exp) => [
              exp?.Organization
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Organization: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(exp.Organization),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              exp?.role
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Role: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(exp.role),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              exp?.duration
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Duration: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(exp.duration) + " Months",
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                    spacing: {
                      after: 200,
                    },
                  })
                : null,
              safeArray(exp?.responsibilities).length > 0
                ? new Paragraph({
                    spacing: {
                      after: 150,
                    },
                    children: [
                      new TextRun({
                        text: "Responsibilities: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              ...safeArray(exp?.responsibilities).map(
                (responsibility) =>
                  new Paragraph({
                    bullet: {
                      level: 0,
                    },
                    children: [
                      new TextRun({
                        text: safeString(responsibility),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
              ),
              new Paragraph({
                spacing: {
                  before: 200,
                },
              }),
            ]),
            // PROJECTS with border
            safeArray(extractedData?.projects).length > 0
              ? new Paragraph({
                  spacing: {
                    after: 200,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "PROJECTS",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            ...safeArray(extractedData?.projects).flatMap((proj, index) => [
              proj?.project
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: `Project#${index + 1}: `,
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(proj.project),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              proj?.role
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Role: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(proj.role),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              proj?.client
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Client: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(proj.client),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              safeArray(proj?.toolsUsed).length > 0
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Tools Used: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeArray(proj.toolsUsed).map(tool => safeString(tool)).join(", "),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              proj?.duration
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Duration: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(proj.duration) + " Months",
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              proj?.description
                ? new Paragraph({
                    children: [
                      new TextRun({
                        text: "Description: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                      new TextRun({
                        text: safeString(proj.description),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                    spacing: {
                      after: 150,
                    },
                  })
                : null,
              safeArray(proj?.responsibilities).length > 0
                ? new Paragraph({
                    spacing: {
                      after: 150,
                    },
                    children: [
                      new TextRun({
                        text: "Responsibilities: ",
                        bold: true,
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
                : null,
              ...safeArray(proj?.responsibilities).map(
                (responsibility) =>
                  new Paragraph({
                    bullet: {
                      level: 0,
                    },
                    children: [
                      new TextRun({
                        text: safeString(responsibility),
                        size: 22,
                        font: "Calibri",
                      }),
                    ],
                  })
              ),
              new Paragraph({
                spacing: {
                  before: 200,
                },
              }),
            ]),
            // EDUCATION with border
            safeArray(extractedData?.education).length > 0
              ? new Paragraph({
                  spacing: {
                    after: 200,
                    before: 200,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "EDUCATION",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            ...safeArray(extractedData?.education).map(
              (edu) =>
                new Paragraph({
                  children: [
                    new TextRun({
                      text: `${safeString(edu?.degree)} - ${safeString(edu?.institution)} (${safeString(edu?.year)})`,
                      size: 22,
                      font: "Calibri",
                    }),
                  ],
                })
            ),
            // Space between Education and Certifications
            safeArray(extractedData?.certifications).length > 0
              ? new Paragraph({
                  spacing: {
                    before: 200,
                  },
                })
              : null,
            // CERTIFICATIONS with border
            safeArray(extractedData?.certifications).length > 0
              ? new Paragraph({
                  spacing: {
                    after: 200,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "CERTIFICATIONS",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            ...safeArray(extractedData?.certifications).map(
              (cert) =>
                new Paragraph({
                  children: [
                    new TextRun({
                      text: `${safeString(cert?.name)} - ${safeString(cert?.issuer)} ${safeString(cert?.date)}`,
                      size: 22,
                      font: "Calibri",
                    }),
                  ],
                })
            ),
            // ACHIEVEMENTS with border
            safeArray(extractedData?.achievements).length > 0
              ? new Paragraph({
                  spacing: {
                    after: 200,
                    before: 300,
                  },
                  border: {
                    bottom: {
                      color: "000000",
                      space: 1,
                      value: "single",
                      size: 6,
                    },
                  },
                  children: [
                    new TextRun({
                      text: "ACHIEVEMENTS",
                      bold: true,
                      size: 22,
                      font: "Arial",
                    }),
                  ],
                })
              : null,
            ...safeArray(extractedData?.achievements).map(
              (achievement) =>
                new Paragraph({
                  bullet: {
                    level: 0,
                  },
                  children: [
                    new TextRun({
                      text: safeString(achievement),
                      size: 22,
                      font: "Calibri",
                    }),
                  ],
                })
            ),
            new Paragraph({
              spacing: {
                before: 200,
              },
            }),
          ].filter(Boolean),
        },
      ],
    });

    // Convert the document to buffer
    const buffer = await Packer.toBuffer(doc);
    return buffer;
  } catch (error) {
    console.error("Error generating DOCX:", error);
    
    // Return a structured error object instead of undefined
    throw new Error(`Failed to generate DOCX document: ${error.message}`);
  }
};

// Alternative: If you want to return a default buffer instead of throwing
export const generateDocxSafe = async (extractedData) => {
  try {
    return await generateDocx(extractedData);
  } catch (error) {
    console.error("Error generating DOCX, returning empty document:", error);
    
    // Return a minimal document as fallback
    const fallbackDoc = new Document({
      sections: [{
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text: "Error generating resume document. Please check the input data.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),
        ],
      }],
    });
    
    return await Packer.toBuffer(fallbackDoc);
  }
};