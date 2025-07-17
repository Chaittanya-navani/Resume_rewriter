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
  BorderStyle,
  Footer,
  HorizontalPositionRelativeFrom,
  VerticalPositionRelativeFrom,
} from "docx";
import axios from "axios";

const downloadImage = async (url) => {
  const response = await axios.get(url, { responseType: "arraybuffer" });
  return Buffer.from(response.data, "binary");
};

export const generateDocx = async (extractedData) => {
  const imageUrl =
    "https://images.pexels.com/photos/28663140/pexels-photo-28663140/free-photo-of-abstract-artistic-textured-surface-in-cool-tones.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&dpr=1";
  const imageBuffer = await downloadImage(imageUrl);

  // Consistent styling variables for ATS optimization
  const HEADING_FONT = "Arial";
  const BODY_FONT = "Calibri";
  const PRIMARY_COLOR = "2C3E50"; // Professional dark blue
  const SECONDARY_COLOR = "E8F1F5"; // Light blue background
  const ACCENT_COLOR = "3498DB"; // Accent blue
  
  // Contact information formatting
  const contactInfo = [];
  if (extractedData?.email) {
    contactInfo.push(extractedData.email);
  }
  if (extractedData?.phone) {
    contactInfo.push(extractedData.phone);
  }
  if (extractedData?.linkedIn) {
    contactInfo.push(extractedData.linkedIn);
  }
  if (extractedData?.location) {
    contactInfo.push(extractedData.location);
  }
  
  const contactInfoText = contactInfo.join(" | ");

  const doc = new Document({
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              // Centered name with improved styling
              extractedData?.name
                ? new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: {
                      after: 120,
                    },
                    children: [
                      new TextRun({
                        text: extractedData?.name?.toUpperCase(),
                        bold: true,
                        size: 28,
                        font: HEADING_FONT,
                        color: PRIMARY_COLOR,
                      }),
                    ],
                  })
                : null,
              // Contact information line - ATS friendly
              contactInfo.length > 0
                ? new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: {
                      after: 200,
                    },
                    children: [
                      new TextRun({
                        text: contactInfoText,
                        size: 20,
                        font: BODY_FONT,
                        color: PRIMARY_COLOR,
                      }),
                    ],
                  })
                : null,
              // Image on the right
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
                        relative: HorizontalPositionRelativeFrom.PAGE,
                        align: "right",
                      },
                      verticalPosition: {
                        relative: VerticalPositionRelativeFrom.PAGE,
                        offset: 0,
                      },
                      wrap: {
                        type: TextWrappingType.SQUARE,
                        side: TextWrappingSide.RIGHT,
                      },
                      margins: {
                        top: 20,
                        bottom: 20,
                        left: 20,
                        right: 20,
                      },
                    },
                  }),
                ],
              }),
            ].filter(Boolean),
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: "Page ",
                    size: 18,
                    font: BODY_FONT,
                    color: PRIMARY_COLOR,
                  }),
                  new TextRun({
                    children: [
                      {
                        type: "PAGE_NUMBER",
                        format: "decimal",
                      },
                    ],
                    size: 18,
                    font: BODY_FONT,
                    color: PRIMARY_COLOR,
                  }),
                  new TextRun({
                    text: " of ",
                    size: 18,
                    font: BODY_FONT,
                    color: PRIMARY_COLOR,
                  }),
                  new TextRun({
                    children: [
                      {
                        type: "PAGE_COUNT",
                        format: "decimal",
                      },
                    ],
                    size: 18,
                    font: BODY_FONT,
                    color: PRIMARY_COLOR,
                  }),
                ],
              }),
            ],
          }),
        },
        properties: {
          pageSize: {
            orientation: "portrait",
          },
          margins: {
            top: 720, // Increased top margin to accommodate header
            right: 720,
            bottom: 720,
            left: 720,
          },
        },
        children: [
          // PROFESSIONAL SUMMARY with border - Enhanced for ATS
          extractedData?.professionalSummary?.length
            ? new Paragraph({
                spacing: {
                  before: 100,
                  after: 200,
                },
                border: {
                  bottom: {
                    color: PRIMARY_COLOR,
                    space: 1,
                    style: BorderStyle.SINGLE,
                    size: 12,
                  },
                },
                children: [
                  new TextRun({
                    text: "PROFESSIONAL SUMMARY",
                    bold: true,
                    size: 24,
                    font: HEADING_FONT,
                    color: ACCENT_COLOR,
                  }),
                ],
              })
            : null,
          ...(extractedData?.professionalSummary?.map(
            (summary, index) =>
              new Paragraph({
                bullet: {
                  level: 0,
                },
                spacing: {
                  before: 80,
                  after: index === extractedData.professionalSummary.length - 1 ? 200 : 80,
                },
                children: [
                  new TextRun({
                    text: summary,
                    size: 22,
                    font: BODY_FONT,
                  }),
                ],
              })
          ) || []),

          // WORK EXPERIENCE with border - Enhanced for ATS
          extractedData?.workExperience?.length
            ? new Paragraph({
                spacing: {
                  before: 200,
                  after: 200,
                },
                border: {
                  bottom: {
                    color: PRIMARY_COLOR,
                    space: 1,
                    style: BorderStyle.SINGLE,
                    size: 12,
                  },
                },
                children: [
                  new TextRun({
                    text: "WORK EXPERIENCE",
                    bold: true,
                    size: 24,
                    font: HEADING_FONT,
                    color: ACCENT_COLOR,
                  }),
                ],
              })
            : null,
          ...(extractedData?.workExperience?.flatMap((exp, index) => [
            exp?.role && exp?.Organization
              ? new Paragraph({
                  spacing: {
                    before: 160,
                  },
                  children: [
                    new TextRun({
                      text: exp?.role,
                      bold: true,
                      size: 22,
                      font: BODY_FONT,
                    }),
                    new TextRun({
                      text: " | ",
                      size: 22,
                      font: BODY_FONT,
                    }),
                    new TextRun({
                      text: exp?.Organization,
                      italics: true,
                      size: 22,
                      font: BODY_FONT,
                    }),
                  ],
                })
              : null,
            exp?.duration
              ? new Paragraph({
                  spacing: {
                    after: 120,
                  },
                  children: [
                    new TextRun({
                      text: exp?.duration,
                      size: 22,
                      font: BODY_FONT,
                      color: PRIMARY_COLOR,
                    }),
                  ],
                })
              : null,
            ...(exp?.responsibilities?.map(
              (responsibility) =>
                new Paragraph({
                  bullet: {
                    level: 0,
                  },
                  spacing: {
                    before: 60,
                    after: 60,
                  },
                  children: [
                    new TextRun({
                      text: responsibility,
                      size: 22,
                      font: BODY_FONT,
                    }),
                  ],
                })
            ) || []),
            index < extractedData.workExperience.length - 1
              ? new Paragraph({
                  spacing: {
                    before: 160,
                    after: 160,
                  },
                })
              : new Paragraph({
                  spacing: {
                    before: 200,
                  },
                }),
          ]) || []),

          // PROJECTS with border - Enhanced for ATS
          extractedData?.projects?.length
            ? new Paragraph({
                spacing: {
                  before: 200,
                  after: 200,
                },
                border: {
                  bottom: {
                    color: PRIMARY_COLOR,
                    space: 1,
                    style: BorderStyle.SINGLE,
                    size: 12,
                  },
                },
                children: [
                  new TextRun({
                    text: "PROJECTS",
                    bold: true,
                    size: 24,
                    font: HEADING_FONT,
                    color: ACCENT_COLOR,
                  }),
                ],
              })
            : null,
          ...(extractedData?.projects?.flatMap((proj, index) => [
            proj?.project
              ? new Paragraph({
                  spacing: {
                    before: 160,
                  },
                  children: [
                    new TextRun({
                      text: proj?.project,
                      bold: true,
                      size: 22,
                      font: BODY_FONT,
                    }),
                    proj?.role
                      ? new TextRun({
                          text: ` | ${proj?.role}`,
                          italics: true,
                          size: 22,
                          font: BODY_FONT,
                        })
                      : null,
                  ],
                })
              : null,
            proj?.duration
              ? new Paragraph({
                  spacing: {
                    after: 100,
                  },
                  children: [
                    new TextRun({
                      text: proj?.duration,
                      size: 22,
                      font: BODY_FONT,
                      color: PRIMARY_COLOR,
                    }),
                  ],
                })
              : null,
            proj?.description
              ? new Paragraph({
                  children: [
                    new TextRun({
                      text: proj?.description,
                      size: 22,
                      font: BODY_FONT,
                    }),
                  ],
                })
              : null,
            proj?.toolsUsed?.length
              ? new Paragraph({
                  spacing: {
                    before: 80,
                    after: index < extractedData.projects.length - 1 ? 200 : 0,
                  },
                  children: [
                    new TextRun({
                      text: "Tools: ",
                      bold: true,
                      size: 22,
                      font: BODY_FONT,
                    }),
                    new TextRun({
                      text: proj?.toolsUsed?.join(", "),
                      size: 22,
                      font: BODY_FONT,
                    }),
                  ],
                })
              : null,
            index < extractedData.projects.length - 1
              ? new Paragraph({
                  spacing: {
                    before: 120,
                    after: 120,
                  },
                })
              : new Paragraph({
                  spacing: {
                    before: 200,
                  },
                }),
          ]) || []),

          // TECHNICAL SKILLS with border - Enhanced for ATS
          Object.keys(extractedData?.technicalSkills || {}).length
            ? new Paragraph({
                spacing: {
                  before: 200,
                  after: 200,
                },
                border: {
                  bottom: {
                    color: PRIMARY_COLOR,
                    space: 1,
                    style: BorderStyle.SINGLE,
                    size: 12,
                  },
                },
                children: [
                  new TextRun({
                    text: "TECHNICAL SKILLS",
                    bold: true,
                    size: 24,
                    font: HEADING_FONT,
                    color: ACCENT_COLOR,
                  }),
                ],
              })
            : null,
          Object.keys(extractedData?.technicalSkills || {}).length > 0
            ? new Table({
                width: {
                  size: 100,
                  type: WidthType.PERCENTAGE,
                },
                borders: {
                  top: {
                    style: BorderStyle.SINGLE,
                    size: 1,
                    color: PRIMARY_COLOR,
                  },
                  bottom: {
                    style: BorderStyle.SINGLE,
                    size: 1,
                    color: PRIMARY_COLOR,
                  },
                  left: {
                    style: BorderStyle.SINGLE,
                    size: 1,
                    color: PRIMARY_COLOR,
                  },
                  right: {
                    style: BorderStyle.SINGLE,
                    size: 1,
                    color: PRIMARY_COLOR,
                  },
                  insideHorizontal: {
                    style: BorderStyle.SINGLE,
                    size: 1,
                    color: PRIMARY_COLOR,
                  },
                  insideVertical: {
                    style: BorderStyle.SINGLE,
                    size: 1,
                    color: PRIMARY_COLOR,
                  },
                },
                rows: [
                  ...Object.keys(extractedData?.technicalSkills || {}).map(
                    (skillCategory) =>
                      new TableRow({
                        tableHeader: true,
                        children: [
                          new TableCell({
                            width: {
                              size: 30,
                              type: WidthType.PERCENTAGE,
                            },
                            shading: {
                              type: ShadingType.CLEAR,
                              color: "FFFFFF",
                              fill: SECONDARY_COLOR,
                            },
                            children: [
                              new Paragraph({
                                alignment: AlignmentType.LEFT,
                                spacing: {
                                  before: 60,
                                  after: 60,
                                },
                                children: [
                                  new TextRun({
                                    text: skillCategory,
                                    bold: true,
                                    size: 22,
                                    font: BODY_FONT,
                                    color: PRIMARY_COLOR,
                                  }),
                                ],
                              }),
                            ],
                            verticalAlign: "center",
                          }),
                          new TableCell({
                            width: {
                              size: 70,
                              type: WidthType.PERCENTAGE,
                            },
                            children: [
                              new Paragraph({
                                alignment: AlignmentType.LEFT,
                                spacing: {
                                  before: 60,
                                  after: 60,
                                },
                                children: [
                                  new TextRun({
                                    text:
                                      extractedData?.technicalSkills?.[
                                        skillCategory
                                      ]?.join(", ") || "",
                                    size: 22,
                                    font: BODY_FONT,
                                  }),
                                ],
                              }),
                            ],
                            verticalAlign: "center",
                          }),
                        ],
                      })
                  ),
                ],
              })
            : null,

          // EDUCATION with border - Enhanced for ATS
          extractedData?.education?.length
            ? new Paragraph({
                spacing: {
                  before: 300,
                  after: 200,
                },
                border: {
                  bottom: {
                    color: PRIMARY_COLOR,
                    space: 1,
                    style: BorderStyle.SINGLE,
                    size: 12,
                  },
                },
                children: [
                  new TextRun({
                    text: "EDUCATION",
                    bold: true,
                    size: 24,
                    font: HEADING_FONT,
                    color: ACCENT_COLOR,
                  }),
                ],
              })
            : null,
          ...(extractedData?.education?.map(
            (edu, index) =>
              new Paragraph({
                spacing: {
                  before: 100,
                  after: index === extractedData.education.length - 1 ? 0 : 100,
                },
                children: [
                  new TextRun({
                    text: edu?.degree || "",
                    bold: true,
                    size: 22,
                    font: BODY_FONT,
                  }),
                  new TextRun({
                    text: ` | ${edu?.institution || ""}`,
                    italics: true,
                    size: 22,
                    font: BODY_FONT,
                  }),
                  new TextRun({
                    text: ` (${edu?.year || ""})`,
                    size: 22,
                    font: BODY_FONT,
                  }),
                ],
              })
          ) || []),

          // CERTIFICATIONS with border - Enhanced for ATS
          extractedData?.certifications?.length
            ? new Paragraph({
                spacing: {
                  before: 300,
                  after: 200,
                },
                border: {
                  bottom: {
                    color: PRIMARY_COLOR,
                    space: 1,
                    style: BorderStyle.SINGLE,
                    size: 12,
                  },
                },
                children: [
                  new TextRun({
                    text: "CERTIFICATIONS",
                    bold: true,
                    size: 24,
                    font: HEADING_FONT,
                    color: ACCENT_COLOR,
                  }),
                ],
              })
            : null,
          ...(extractedData?.certifications?.map(
            (cert, index) =>
              new Paragraph({
                spacing: {
                  before: 100,
                  after: index === extractedData.certifications.length - 1 ? 0 : 100,
                },
                children: [
                  new TextRun({
                    text: cert?.name || "",
                    bold: true,
                    size: 22,
                    font: BODY_FONT,
                  }),
                  new TextRun({
                    text: ` | ${cert?.issuer || ""}`,
                    italics: true,
                    size: 22,
                    font: BODY_FONT,
                  }),
                  new TextRun({
                    text: ` (${cert?.date || ""})`,
                    size: 22,
                    font: BODY_FONT,
                  }),
                ],
              })
          ) || []),
        ].filter(Boolean),
      },
    ],
  });

  // Convert the document to buffer
  const buffer = await Packer.toBuffer(doc);
  return buffer;
};